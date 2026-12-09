from __future__ import annotations

import httpx

from .config import Settings


class CasdoorError(Exception):
    def __init__(self, message: str):
        self.message = message
        super().__init__(message)


class CasdoorAdmin:
    def __init__(self, settings: Settings, *, client: httpx.Client | None = None):
        self.settings = settings
        self.client = client or httpx.Client(timeout=15, follow_redirects=False)
        self._owns_client = client is None

    def _request(self, method: str, endpoint: str, *, query=None, body=None):
        if not self.settings.user_admin_configured:
            raise CasdoorError("Casdoor user administration is not configured")
        params = {
            "clientId": self.settings.casdoor_client_id,
            "clientSecret": self.settings.casdoor_client_secret,
            **(query or {}),
        }
        try:
            response = self.client.request(
                method,
                f"{self.settings.casdoor_url}/api/{endpoint}",
                params=params,
                json=body,
                headers={"Content-Type": "application/json"},
            )
        except httpx.HTTPError:
            raise CasdoorError("Casdoor API request failed") from None
        try:
            payload = response.json()
        except ValueError:
            raise CasdoorError("Casdoor returned an invalid response") from None
        if not isinstance(payload, dict) or payload.get("status") != "ok":
            message = payload.get("msg") if isinstance(payload, dict) else None
            raise CasdoorError(str(message or "Casdoor rejected the request"))
        if response.status_code != 200:
            raise CasdoorError(f"Casdoor returned HTTP {response.status_code}")
        return payload.get("data")

    def create_user(self, *, username: str, display_name: str, email: str, password: str):
        return self._request("POST", "add-user", body={
            "owner": self.settings.casdoor_organization,
            "name": username,
            "displayName": display_name,
            "email": email,
            "emailVerified": True,
            "password": password,
            "type": "normal-user",
            "signupApplication": self.settings.casdoor_application,
            "properties": {},
        })

    def get_user(self, username: str) -> dict:
        value = self._request("GET", "get-user", query={
            "id": f"{self.settings.casdoor_organization}/{username}",
        })
        if not isinstance(value, dict):
            raise CasdoorError("Casdoor user response is invalid")
        return value

    def set_password(self, username: str, password: str):
        user = self.get_user(username)
        return self._request("POST", "update-user", query={
            "id": f"{self.settings.casdoor_organization}/{username}",
        }, body={**user, "password": password})

    def set_forbidden(self, username: str, forbidden: bool):
        user = self.get_user(username)
        return self._request("POST", "update-user", query={
            "id": f"{self.settings.casdoor_organization}/{username}",
        }, body={**user, "isForbidden": forbidden})

    def delete_user(self, username: str):
        user = self.get_user(username)
        return self._request("POST", "delete-user", body=user)

    def close(self):
        if self._owns_client:
            self.client.close()
