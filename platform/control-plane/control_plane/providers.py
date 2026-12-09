from urllib.parse import urlsplit
import httpx

from .config import Settings


class ProviderNotConfigured(Exception):
    pass


class ProviderError(Exception):
    def __init__(self, status: int, message: str, *, uncertain: bool = False):
        self.status, self.message, self.uncertain = status, message, uncertain
        super().__init__(message)


class OpenAICompatibleProvider:
    """Server-side OpenAI-compatible transport; credentials never leave this process."""
    def __init__(self, settings: Settings):
        self.settings = settings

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
            async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=10), follow_redirects=False) as client:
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
