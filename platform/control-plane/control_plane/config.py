from __future__ import annotations

import os
from dataclasses import dataclass
from decimal import Decimal


def _integer(name: str, default: int, minimum: int = 0) -> int:
    raw = os.getenv(name, str(default))
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer") from exc
    if value < minimum:
        raise ValueError(f"{name} must be >= {minimum}")
    return value


@dataclass(frozen=True)
class Settings:
    database_url: str
    oidc_issuer: str
    oidc_audience: str
    oidc_jwks_url: str
    ai_base_url: str
    ai_model: str
    ai_api_key: str
    ai_allowed_models: tuple[str, ...]
    ocr_base_url: str
    ocr_model: str
    ocr_api_key: str
    casdoor_url: str
    casdoor_client_id: str
    casdoor_client_secret: str
    casdoor_organization: str
    casdoor_application: str
    ai_max_input_tokens: int
    ai_max_output_tokens: int
    slurm_profile: str
    hpc_worker_concurrency: int
    default_plan: str
    default_quotas: dict[str, tuple[Decimal, str]]
    auto_create_schema: bool

    @classmethod
    def from_env(cls) -> "Settings":
        models = tuple(
            item.strip()
            for item in os.getenv("CABLESIM_AI_ALLOWED_MODELS", os.getenv("CABLESIM_AI_MODEL", "")).split(",")
            if item.strip()
        )
        return cls(
            database_url=os.getenv("CABLESIM_DATABASE_URL", "sqlite:///./control-plane.sqlite"),
            # OIDC issuer is an exact identifier; preserve a provider's trailing slash.
            oidc_issuer=os.getenv("CABLESIM_OIDC_ISSUER", "").strip(),
            oidc_audience=os.getenv("CABLESIM_OIDC_AUDIENCE", ""),
            oidc_jwks_url=os.getenv("CABLESIM_OIDC_JWKS_URL", ""),
            ai_base_url=os.getenv("CABLESIM_AI_BASE_URL", "").rstrip("/"),
            ai_model=os.getenv("CABLESIM_AI_MODEL", ""),
            ai_api_key=os.getenv("CABLESIM_AI_API_KEY", ""),
            ai_allowed_models=models,
            ocr_base_url=os.getenv("CABLESIM_OCR_BASE_URL", "").rstrip("/"),
            ocr_model=os.getenv("CABLESIM_OCR_MODEL", ""),
            ocr_api_key=os.getenv("CABLESIM_OCR_API_KEY", ""),
            casdoor_url=os.getenv("CABLESIM_CASDOOR_URL", "").strip().rstrip("/"),
            casdoor_client_id=os.getenv("CABLESIM_CASDOOR_CLIENT_ID", "").strip(),
            casdoor_client_secret=os.getenv("CABLESIM_CASDOOR_CLIENT_SECRET", ""),
            casdoor_organization=os.getenv("CABLESIM_CASDOOR_ORGANIZATION", "cablesim").strip() or "cablesim",
            casdoor_application=os.getenv("CABLESIM_CASDOOR_APPLICATION", "cablesim-workbench").strip() or "cablesim-workbench",
            ai_max_input_tokens=_integer("CABLESIM_AI_MAX_INPUT_TOKENS", 8192, 1),
            ai_max_output_tokens=_integer("CABLESIM_AI_MAX_OUTPUT_TOKENS", 4096, 1),
            slurm_profile=os.getenv("CABLESIM_SLURM_PROFILE", ""),
            hpc_worker_concurrency=_integer("CABLESIM_HPC_WORKERS", 2, 1),
            default_plan=os.getenv("CABLESIM_DEFAULT_PLAN", "starter"),
            default_quotas={
                "ai_requests": (Decimal(os.getenv("CABLESIM_STARTER_AI_REQUESTS", "1000")), "request"),
                "ai_input_tokens": (Decimal(os.getenv("CABLESIM_STARTER_AI_INPUT_TOKENS", "1000000")), "token"),
                "ai_output_tokens": (Decimal(os.getenv("CABLESIM_STARTER_AI_OUTPUT_TOKENS", "250000")), "token"),
                "hpc_core_hours": (Decimal(os.getenv("CABLESIM_STARTER_HPC_CORE_HOURS", "0")), "core_hour"),
                "hpc_gpu_hours": (Decimal(os.getenv("CABLESIM_STARTER_HPC_GPU_HOURS", "0")), "gpu_hour"),
                "hpc_memory_gb_hours": (Decimal(os.getenv("CABLESIM_STARTER_HPC_MEMORY_GB_HOURS", "0")), "gb_hour"),
                "storage_gb_days": (Decimal(os.getenv("CABLESIM_STARTER_STORAGE_GB_DAYS", "0")), "gb_day"),
            },
            auto_create_schema=os.getenv("CABLESIM_AUTO_CREATE_SCHEMA", "").lower() in ("1", "true", "yes"),
        )

    @property
    def oidc_configured(self) -> bool:
        return bool(self.oidc_issuer and self.oidc_audience and self.oidc_jwks_url)

    @property
    def ai_configured(self) -> bool:
        return bool(self.ai_base_url and self.ai_model and self.ai_api_key and self.ai_allowed_models)

    @property
    def ocr_configured(self) -> bool:
        return bool(self.ocr_base_url and self.ocr_model and self.ocr_api_key)

    @property
    def user_admin_configured(self) -> bool:
        return bool(self.casdoor_url and self.casdoor_client_id and self.casdoor_client_secret)

    @property
    def slurm_configured(self) -> bool:
        return bool(self.slurm_profile)
