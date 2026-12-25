"""Smoke test: the app starts and reports its health."""


def test_health_reports_status_and_mode(client):
    resp = client.get("/v1/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "healthy"
    assert body["mode"] == "enforce"
    # Every response carries a request ID for log correlation.
    assert resp.headers["X-Request-ID"]
