from dataclasses import dataclass
import json
from urllib.parse import urlsplit
import httpx

from .config import Settings

MAX_STREAM_BYTES = 8 * 1024 * 1024
MAX_OCR_RESPONSE_BYTES = 32 * 1024 * 1024


class ProviderNotConfigured(Exception):
    pass


class ProviderError(Exception):
    def __init__(self, status: int, message: str, *, uncertain: bool = False,
                 upstream_status: int | None = None):
        self.status, self.message, self.uncertain = status, message, uncertain
        self.upstream_status = upstream_status
        super().__init__(message)


@dataclass
class ProviderStreamMetadata:
    model: str
    provider_request_id: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None

    @property
    def usage(self) -> dict:
        usage = {"usage_known": self.input_tokens is not None and self.output_tokens is not None}
        if self.input_tokens is not None:
            usage["input_tokens"] = self.input_tokens
        if self.output_tokens is not None:
            usage["output_tokens"] = self.output_tokens
        return usage


@dataclass(frozen=True)
class ProviderStreamChunk:
    line: str
    done: bool = False


@dataclass
class ProviderStream:
    chunks: object
    metadata: ProviderStreamMetadata

    def __aiter__(self):
        return self.chunks


class OpenAICompatibleProvider:
    """Server-side OpenAI-compatible transport; credentials never leave this process."""
    def __init__(self, settings: Settings, *, transport=None):
        self.settings = settings
        self.transport = transport

    def validate(self, model: str, max_tokens: int) -> None:
        parsed = urlsplit(self.settings.ai_base_url)
        if not self.settings.ai_configured:
            raise ProviderNotConfigured("AI provider is not configured")
        if parsed.scheme != "https" and parsed.hostname not in ("127.0.0.1", "localhost"):
            raise ProviderNotConfigured("AI provider must use HTTPS outside localhost")
        if parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ProviderNotConfigured("AI base URL contains forbidden URL components")
        if model not in self.settings.ai_allowed_models:
            raise ValueError("model is not allowed by server-side policy")
        if not 1 <= max_tokens <= self.settings.ai_max_output_tokens:
            raise ValueError("max_tokens exceeds server-side policy")

    async def complete(self, *, model: str, messages: list[dict], max_tokens: int) -> tuple[dict, dict]:
        self.validate(model, max_tokens)
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=10), follow_redirects=False,
                                         transport=self.transport) as client:
                response = await client.post(self.settings.ai_base_url + "/chat/completions",
                    headers={"Authorization": "Bearer " + self.settings.ai_api_key},
                    json={"model": model, "messages": messages, "max_tokens": max_tokens, "stream": False})
        except httpx.HTTPError:
            raise ProviderError(503, "AI provider could not be reached; usage may require reconciliation", uncertain=True) from None
        if response.status_code != 200:
            raise ProviderError(502 if response.status_code >= 500 else response.status_code,
                                f"AI provider returned HTTP {response.status_code}",
                                uncertain=response.status_code >= 500)
        if len(response.content) > 8 * 1024 * 1024:
            raise ProviderError(502, "AI provider response exceeded the 8 MiB limit", uncertain=True)
        try:
            payload = response.json()
        except ValueError:
            raise ProviderError(502, "AI provider returned invalid JSON", uncertain=True) from None
        if not isinstance(payload, dict) or not isinstance(payload.get("choices"), list) or not payload["choices"]:
            raise ProviderError(502, "AI provider response is invalid", uncertain=True)
        raw = payload.get("usage")
        usage = {}
        if isinstance(raw, dict):
            for source, target in (("prompt_tokens", "input_tokens"), ("completion_tokens", "output_tokens")):
                value = raw.get(source)
                if type(value) is int and value >= 0:
                    usage[target] = value
        metadata = {"provider_request_id": response.headers.get("x-request-id") or response.headers.get("request-id"),
                    "model": str(payload.get("model") or model)[:100],
                    "usage_known": "input_tokens" in usage and "output_tokens" in usage}
        return payload, {**metadata, **usage}

    def stream(self, *, model: str, messages: list[dict], max_tokens: int) -> ProviderStream:
        self.validate(model, max_tokens)
        metadata = ProviderStreamMetadata(model=model[:100])

        async def chunks():
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=10), follow_redirects=False,
                                             transport=self.transport) as client:
                    async with client.stream(
                        "POST",
                        self.settings.ai_base_url + "/chat/completions",
                        headers={"Authorization": "Bearer " + self.settings.ai_api_key,
                                 "Content-Type": "application/json"},
                        json={"model": model, "messages": messages, "max_tokens": max_tokens,
                              "stream": True, "stream_options": {"include_usage": True}},
                    ) as response:
                        if response.status_code != 200:
                            raise ProviderError(response.status_code,
                                                f"AI provider returned HTTP {response.status_code}",
                                                uncertain=response.status_code >= 500,
                                                upstream_status=response.status_code)
                        metadata.provider_request_id = (
                            (response.headers.get("x-request-id") or response.headers.get("request-id") or "")[:160]
                            or None
                        )
                        received = 0
                        async for line in response.aiter_lines():
                            if not line.startswith("data:"):
                                continue
                            encoded = (line + "\n\n").encode("utf-8")
                            received += len(encoded)
                            if received > MAX_STREAM_BYTES:
                                raise ProviderError(502, "AI provider stream exceeded the 8 MiB limit",
                                                    uncertain=True)
                            data = line[5:].strip()
                            if data == "[DONE]":
                                yield ProviderStreamChunk(line=line, done=True)
                                return
                            if data:
                                try:
                                    payload = json.loads(data)
                                except (TypeError, ValueError):
                                    payload = None
                                if isinstance(payload, dict):
                                    returned_model = payload.get("model")
                                    if isinstance(returned_model, str) and returned_model:
                                        metadata.model = returned_model[:100]
                                    usage = payload.get("usage")
                                    if isinstance(usage, dict):
                                        input_tokens = usage.get("prompt_tokens")
                                        output_tokens = usage.get("completion_tokens")
                                        if type(input_tokens) is int and input_tokens >= 0:
                                            metadata.input_tokens = input_tokens
                                        if type(output_tokens) is int and output_tokens >= 0:
                                            metadata.output_tokens = output_tokens
                            yield ProviderStreamChunk(line=line)
            except ProviderError:
                raise
            except httpx.HTTPError:
                raise ProviderError(503, "AI provider stream failed; usage may require reconciliation",
                                    uncertain=True) from None

        return ProviderStream(chunks(), metadata)


class OCRProvider:
    """Server-side Mistral-compatible OCR transport."""

    def __init__(self, settings: Settings, *, transport=None):
        self.settings = settings
        self.transport = transport

    def validate(self) -> None:
        parsed = urlsplit(self.settings.ocr_base_url)
        if not self.settings.ocr_configured:
            raise ProviderNotConfigured("OCR provider is not configured")
        if not parsed.hostname or (parsed.scheme != "https" and parsed.hostname not in ("127.0.0.1", "localhost")):
            raise ProviderNotConfigured("OCR provider must use HTTPS outside localhost")
        if parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ProviderNotConfigured("OCR base URL contains forbidden URL components")

    async def ocr(self, *, body: dict) -> dict:
        self.validate()
        payload = {"model": self.settings.ocr_model, **body}
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=10), follow_redirects=False,
                                         transport=self.transport) as client:
                async with client.stream(
                    "POST",
                    self.settings.ocr_base_url + "/ocr",
                    headers={"Authorization": "Bearer " + self.settings.ocr_api_key,
                             "Content-Type": "application/json"},
                    json=payload,
                ) as response:
                    if response.status_code != 200:
                        raise ProviderError(502 if response.status_code >= 500 else response.status_code,
                                            f"OCR provider returned HTTP {response.status_code}",
                                            uncertain=response.status_code >= 500)
                    content = bytearray()
                    async for chunk in response.aiter_bytes():
                        content.extend(chunk)
                        if len(content) > MAX_OCR_RESPONSE_BYTES:
                            raise ProviderError(502, "OCR provider response exceeded the 32 MiB limit",
                                                uncertain=True)
        except ProviderError:
            raise
        except httpx.HTTPError:
            raise ProviderError(503, "OCR provider could not be reached; usage may require reconciliation",
                                uncertain=True) from None
        try:
            result = json.loads(content)
        except (TypeError, ValueError):
            raise ProviderError(502, "OCR provider returned invalid JSON", uncertain=True) from None
        if not isinstance(result, dict):
            raise ProviderError(502, "OCR provider response is invalid", uncertain=True)
        return result
