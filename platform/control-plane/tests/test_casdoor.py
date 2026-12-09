from dataclasses import replace
import json

import httpx
import pytest

from control_plane.casdoor import CasdoorAdmin, CasdoorError
from control_plane.config import Settings


def _settings():
    return replace(
        Settings.from_env(),
        casdoor_url="https://identity.test",
        casdoor_client_id="server-app",
        casdoor_client_secret="server-secret",
        casdoor_organization="cablesim",
        casdoor_application="cablesim-workbench",
    )


def test_casdoor_admin_uses_fifteen_second_timeout_without_redirects():
    casdoor = CasdoorAdmin(_settings())
    try:
        assert casdoor.client.timeout.connect == 15
        assert casdoor.client.timeout.read == 15
        assert casdoor.client.follow_redirects is False
    finally:
        casdoor.close()


def test_casdoor_admin_uses_authenticated_json_api_for_user_lifecycle():
    requests = []
    remote_user = {
        "id": "casdoor-user-uuid",
        "owner": "cablesim",
        "name": "sample.user",
        "displayName": "Sample User",
        "email": "sample@example.test",
        "emailVerified": True,
        "isForbidden": False,
        "password": "",
    }

    def handler(request):
        requests.append(request)
        if request.url.path.endswith("/add-user"):
            body = json.loads(request.content)
            assert body == {
                "owner": "cablesim",
                "name": "sample.user",
                "displayName": "Sample User",
                "email": "sample@example.test",
                "emailVerified": True,
                "password": "InitialPassword123!",
                "type": "normal-user",
                "signupApplication": "cablesim-workbench",
                "properties": {},
            }
            return httpx.Response(200, json={"status": "ok", "data": True})
        if request.url.path.endswith("/get-user"):
            assert request.url.params["id"] == "cablesim/sample.user"
            return httpx.Response(200, json={"status": "ok", "data": dict(remote_user)})
        if request.url.path.endswith("/update-user"):
            remote_user.update(json.loads(request.content))
            return httpx.Response(200, json={"status": "ok", "data": True})
        if request.url.path.endswith("/delete-user"):
            assert "id" not in request.url.params
            assert json.loads(request.content)["name"] == "sample.user"
            return httpx.Response(200, json={"status": "ok", "data": True})
        raise AssertionError(request.url)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        casdoor = CasdoorAdmin(_settings(), client=client)
        casdoor.create_user(
            username="sample.user",
            display_name="Sample User",
            email="sample@example.test",
            password="InitialPassword123!",
        )
        assert casdoor.get_user("sample.user")["id"] == "casdoor-user-uuid"
        casdoor.set_password("sample.user", "UpdatedPassword123!")
        casdoor.set_forbidden("sample.user", True)
        casdoor.delete_user("sample.user")

    assert len(requests) == 8
    for request in requests:
        assert request.url.params["clientId"] == "server-app"
        assert request.url.params["clientSecret"] == "server-secret"
        assert request.headers["Content-Type"] == "application/json"
    updates = [json.loads(request.content) for request in requests if request.url.path.endswith("/update-user")]
    assert updates[0]["password"] == "UpdatedPassword123!"
    assert updates[1]["isForbidden"] is True


@pytest.mark.parametrize(
    "handler,expected_message",
    [
        (lambda request: httpx.Response(200, json={"status": "error", "msg": "user already exists"}), "user already exists"),
        (lambda request: (_ for _ in ()).throw(httpx.ConnectError("transport exposed secret", request=request)), "Casdoor API request failed"),
    ],
)
def test_casdoor_errors_check_envelope_and_sanitize_transport(handler, expected_message):
    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        casdoor = CasdoorAdmin(_settings(), client=client)
        with pytest.raises(CasdoorError) as error:
            casdoor.create_user(
                username="sample.user",
                display_name="Sample User",
                email="sample@example.test",
                password="Password123!",
            )
    assert str(error.value) == expected_message
