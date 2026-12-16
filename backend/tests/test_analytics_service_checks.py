"""Environment-gated checks formerly run as standalone JavaScript scripts."""

import os
from urllib.parse import urljoin

import pytest


def _required_env(name: str) -> str:
    value = os.getenv(name)
    if not value:
        pytest.skip(f"{name} is required for this service check")
    return value


def _rust_grpc_target() -> str:
    target = os.getenv("ANALYTICS_GRPC_URL") or os.getenv("RUST_ANALYTICS_GRPC_URL")
    if not target:
        pytest.skip("Set ANALYTICS_GRPC_URL or RUST_ANALYTICS_GRPC_URL to run gRPC checks")
    return target


def _backend_auth_headers() -> dict[str, str]:
    token = _required_env("BACKEND_TEST_AUTH_TOKEN")
    return {"Authorization": f"Bearer {token}"}


def _http_get(url: str):
    requests = pytest.importorskip("requests")
    return requests.get(url, timeout=10)


def _prometheus_counter(metrics_url: str, name: str) -> float:
    requests = pytest.importorskip("requests")
    response = requests.get(metrics_url, timeout=10)
    response.raise_for_status()
    for line in response.text.splitlines():
        if line.startswith(f"{name} "):
            return float(line.split()[1])
    raise AssertionError(f"{name} was not exposed")


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_grpc_metrics_refresh():
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    grpc = pytest.importorskip("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        pytest.skip(f"Generated gRPC helpers are unavailable: {error}")

    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        response = stub.UpdateBktSkillMetrics(
            analytics_pb2.UpdateBktSkillMetricsRequest(),
            metadata=(("x-api-key", api_key),),
            timeout=10,
        )
        assert response.success
    finally:
        channel.close()


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_grpc_health_reports_ready():
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    grpc = pytest.importorskip("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        pytest.skip(f"Generated gRPC helpers are unavailable: {error}")

    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        response = stub.GetHealth(
            analytics_pb2.HealthRequest(),
            metadata=(("x-api-key", api_key),),
            timeout=5,
        )
        assert response.status == "ok"
        assert response.timestamp
    finally:
        channel.close()


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_polars_batch_returns_user_summary():
    """Read-only integration check for the database-backed Polars gRPC path."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_TEST_USER_ID")
    metrics_url = _required_env("RUST_ANALYTICS_METRICS_URL")
    grpc = pytest.importorskip("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        pytest.skip(f"Generated gRPC helpers are unavailable: {error}")

    before = _prometheus_counter(metrics_url, "polars_batch_users_total")
    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        response = stub.ProcessAnalyticsForUsers(
            analytics_pb2.ProcessAnalyticsForUsersRequest(user_ids=[user_id, user_id]),
            metadata=(("x-api-key", api_key),),
            timeout=30,
        )
        assert response.success
        assert response.processed_users == 1
        assert len(response.user_summaries) == 1
        summary = response.user_summaries[0]
        assert summary.user_id == user_id
        assert summary.average_quiz_score >= 0
        assert summary.total_study_minutes >= 0
        assert summary.progress_records >= 0
        assert summary.quiz_records >= 0
        assert summary.study_days >= 0
    finally:
        channel.close()

    assert _prometheus_counter(metrics_url, "polars_batch_users_total") >= (
        before + response.processed_users
    )


@pytest.mark.integration
@pytest.mark.grpc
@pytest.mark.parametrize(
    "user_ids",
    [
        ["not-a-uuid"],
        [f"00000000-0000-0000-0000-{index:012d}" for index in range(501)],
    ],
    ids=["malformed-user-id", "batch-over-limit"],
)
def test_rust_analytics_polars_batch_rejects_invalid_requests(user_ids):
    """Validation failures must be gRPC INVALID_ARGUMENT without database access."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    grpc = pytest.importorskip("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        pytest.skip(f"Generated gRPC helpers are unavailable: {error}")

    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        with pytest.raises(grpc.RpcError) as error:
            stub.ProcessAnalyticsForUsers(
                analytics_pb2.ProcessAnalyticsForUsersRequest(user_ids=user_ids),
                metadata=(("x-api-key", api_key),),
                timeout=10,
            )
        assert error.value.code() == grpc.StatusCode.INVALID_ARGUMENT
    finally:
        channel.close()


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_burn_rpc_runs_registered_artifact():
    """End-to-end Burn test; fixture user must have an active logistic artifact."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_BURN_TEST_USER_ID")
    metrics_url = _required_env("RUST_ANALYTICS_METRICS_URL")
    grpc = pytest.importorskip("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        pytest.skip(f"Generated gRPC helpers are unavailable: {error}")

    before = _prometheus_counter(metrics_url, "burn_prediction_total")
    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        response = stub.PredictBurnModel(
            analytics_pb2.PredictBurnRequest(user_id=user_id, features=[0.0] * 8),
            metadata=(("x-api-key", api_key),),
            timeout=30,
        )
        assert 0.0 <= response.retention_score <= 1.0
        assert response.model_version
    finally:
        channel.close()

    assert _prometheus_counter(metrics_url, "burn_prediction_total") >= before + 1


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_burn_uses_volume_manifest_without_registry_row():
    """The model-volume pointer must survive a missing active DB row."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_BURN_VOLUME_ONLY_USER_ID")
    grpc = pytest.importorskip("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        pytest.skip(f"Generated gRPC helpers are unavailable: {error}")

    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        response = stub.PredictBurnModel(
            analytics_pb2.PredictBurnRequest(user_id=user_id, features=[0.0] * 8),
            metadata=(("x-api-key", api_key),),
            timeout=30,
        )
        assert 0.0 <= response.retention_score <= 1.0
        assert response.model_version
    finally:
        channel.close()


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_linfa_artifact_is_used_by_performance_grpc():
    """A deployed Linfa artifact must contribute to the gRPC prediction."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_LINFA_TEST_USER_ID")
    metrics_url = _required_env("RUST_ANALYTICS_METRICS_URL")
    grpc = pytest.importorskip("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        pytest.skip(f"Generated gRPC helpers are unavailable: {error}")

    before = _prometheus_counter(metrics_url, "linfa_prediction_total")
    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        response = stub.PredictPerformance(
            analytics_pb2.PredictPerformanceRequest(
                user_id=user_id,
                skill_id="ci-linfa-smoke-skill",
            ),
            metadata=(("x-api-key", api_key),),
            timeout=30,
        )
        assert 0.0 <= response.score <= 1.0
    finally:
        channel.close()

    assert _prometheus_counter(metrics_url, "linfa_prediction_total") > before


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_cannot_update_authoritative_quiz_attempts():
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    grpc = pytest.importorskip("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        pytest.skip(f"Generated gRPC helpers are unavailable: {error}")

    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        with pytest.raises(grpc.RpcError) as error:
            stub.UpdateAttemptMetrics(
                analytics_pb2.AttemptMetricsRequest(
                    attempt_id="attempt-1",
                    user_id="user-1",
                    correct=True,
                    skill_id="topic-1",
                    score=100,
                ),
                metadata=(("x-api-key", api_key),),
                timeout=5,
            )
        assert error.value.code() == grpc.StatusCode.FAILED_PRECONDITION
    finally:
        channel.close()


@pytest.mark.integration
@pytest.mark.http
def test_rust_analytics_health_endpoint():
    base_url = _required_env("RUST_ANALYTICS_URL").rstrip("/") + "/"
    response = _http_get(urljoin(base_url, "health"))
    assert response.status_code == 200
    assert response.json().get("status") == "ok"


@pytest.mark.integration
@pytest.mark.http
def test_rust_analytics_readiness_endpoint():
    base_url = _required_env("RUST_ANALYTICS_URL").rstrip("/") + "/"
    response = _http_get(urljoin(base_url, "ready"))
    assert response.status_code == 200
    assert response.json().get("status") == "ready"


@pytest.mark.integration
@pytest.mark.http
def test_rust_analytics_metrics_are_scrapable_without_api_key():
    base_url = _required_env("RUST_ANALYTICS_URL").rstrip("/") + "/"
    response = _http_get(urljoin(base_url, "metrics"))
    assert response.status_code == 200
    assert "burn_prediction_total" in response.text
    assert "linfa_prediction_total" in response.text
    assert "polars_batch_users_total" in response.text


@pytest.mark.integration
@pytest.mark.http
def test_backend_health_endpoint():
    base_url = _required_env("BACKEND_URL").rstrip("/") + "/"
    response = _http_get(urljoin(base_url, "v1/health"))
    assert response.status_code == 200


@pytest.mark.integration
@pytest.mark.http
def test_backend_api_health_endpoint():
    base_url = _required_env("BACKEND_URL").rstrip("/") + "/"
    response = _http_get(urljoin(base_url, "api/health"))
    assert response.status_code == 200


@pytest.mark.integration
@pytest.mark.http
def test_search_api_returns_a_result_collection():
    requests = pytest.importorskip("requests")
    base_url = _required_env("BACKEND_URL").rstrip("/") + "/"

    response = requests.get(
        urljoin(base_url, "v1/search"),
        params={"query": "cardiology", "page": 1, "limit": 10},
        headers=_backend_auth_headers(),
        timeout=10,
    )
    assert response.status_code == 200
    body = response.json()
    results = body.get("data")
    if isinstance(results, dict):
        results = results.get("data", results.get("results"))
    assert isinstance(results, list)


@pytest.mark.integration
@pytest.mark.http
def test_search_api_supports_pagination():
    requests = pytest.importorskip("requests")
    base_url = _required_env("BACKEND_URL").rstrip("/") + "/"

    response = requests.get(
        urljoin(base_url, "v1/search"),
        params={"query": "medicine", "page": 2, "limit": 5},
        headers=_backend_auth_headers(),
        timeout=10,
    )
    assert response.status_code == 200
    assert response.json().get("data") is not None


@pytest.mark.integration
@pytest.mark.http
@pytest.mark.parametrize("query", ["", "a"])
def test_search_api_rejects_queries_below_the_minimum_length(query):
    requests = pytest.importorskip("requests")
    base_url = _required_env("BACKEND_URL").rstrip("/") + "/"

    response = requests.get(
        urljoin(base_url, "v1/search"),
        params={"query": query},
        headers=_backend_auth_headers(),
        timeout=10,
    )
    assert response.status_code != 200


@pytest.mark.integration
@pytest.mark.http
def test_batch_analytics_endpoint_accepts_configured_test_events():
    requests = pytest.importorskip("requests")
    base_url = _required_env("BACKEND_URL").rstrip("/") + "/"
    token = _required_env("BACKEND_TEST_AUTH_TOKEN")
    user_id = _required_env("BACKEND_TEST_USER_ID")
    skill_id = _required_env("BACKEND_TEST_SKILL_ID")

    from datetime import datetime, timezone
    from uuid import uuid4

    timestamp = datetime.now(timezone.utc).isoformat()
    payload = {
        "events": [
            {
                "user_id": user_id,
                "event_type": "question_answered",
                "skill_id": skill_id,
                "timestamp": timestamp,
                "metadata": {
                    "is_correct": True,
                    "question_id": str(uuid4()),
                    "difficulty": 0.7,
                },
            }
        ]
    }
    response = requests.post(
        urljoin(base_url, "v1/ai-analytics/events/batch"),
        json=payload,
        headers={"Authorization": f"Bearer {token}"},
        timeout=15,
    )
    assert 200 <= response.status_code < 300, response.text
