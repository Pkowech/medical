"""Environment-gated checks formerly run as standalone JavaScript scripts."""

import importlib
import json
import os
from pathlib import Path
from urllib.parse import urljoin

import pytest


def _skip_or_fail(reason: str) -> None:
    if os.getenv("RUST_ANALYTICS_REQUIRE_GRPC_TESTS") == "1":
        pytest.fail(reason)
    pytest.skip(reason)


def _required_module(name: str):
    try:
        return importlib.import_module(name)
    except ImportError as error:
        _skip_or_fail(f"Python dependency {name!r} is unavailable: {error}")


def _grpc_modules():
    grpc = _required_module("grpc")
    try:
        import analytics_pb2
        import analytics_pb2_grpc
    except (ImportError, RuntimeError) as error:
        _skip_or_fail(f"Generated gRPC helpers are unavailable: {error}")
    return grpc, analytics_pb2, analytics_pb2_grpc


def _required_env(name: str) -> str:
    value = os.getenv(name)
    if not value:
        _skip_or_fail(f"{name} is required for this service check")
    return value


def _rust_grpc_target() -> str:
    target = os.getenv("ANALYTICS_GRPC_URL") or os.getenv("RUST_ANALYTICS_GRPC_URL")
    if not target:
        _skip_or_fail("Set ANALYTICS_GRPC_URL or RUST_ANALYTICS_GRPC_URL to run gRPC checks")
    return target


def _linfa_active_artifact_path() -> Path:
    configured_path = Path(_required_env("LINFA_MODEL_PATH"))
    manifest_path = configured_path.with_suffix(".active.json")
    if not manifest_path.is_file():
        return configured_path
    manifest = json.loads(manifest_path.read_bytes())
    version = manifest.get("version")
    artifact_name = manifest.get("artifact_path")
    if (
        not isinstance(version, str)
        or not version
        or not isinstance(artifact_name, str)
        or Path(artifact_name).name != artifact_name
        or artifact_name != f"{configured_path.stem}.{version}.json"
    ):
        raise AssertionError("Linfa active manifest does not point to its versioned artifact")
    return configured_path.parent / artifact_name


def _backend_auth_headers() -> dict[str, str]:
    token = _required_env("BACKEND_TEST_AUTH_TOKEN")
    return {"Authorization": f"Bearer {token}"}


def _http_get(url: str):
    requests = _required_module("requests")
    return requests.get(url, timeout=10)


def _prometheus_counter(metrics_url: str, name: str) -> float:
    requests = _required_module("requests")
    response = requests.get(metrics_url, timeout=10)
    response.raise_for_status()
    for line in response.text.splitlines():
        if line.startswith(f"{name} "):
            return float(line.split()[1])
    raise AssertionError(f"{name} was not exposed")


def _prometheus_labeled_counter(
    metrics_url: str, name: str, labels: dict[str, str]
) -> float:
    requests = _required_module("requests")
    response = requests.get(metrics_url, timeout=10)
    response.raise_for_status()
    label_set = ",".join(f'{key}="{value}"' for key, value in labels.items())
    sample_prefix = f"{name}{{{label_set}}} "
    for line in response.text.splitlines():
        if line.startswith(sample_prefix):
            return float(line[len(sample_prefix) :].split()[0])
    raise AssertionError(f"{name} with labels {labels!r} was not exposed")


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_grpc_metrics_refresh():
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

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
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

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
def test_rust_analytics_grpc_requires_api_key():
    target = _rust_grpc_target()
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        for metadata in ((), (("x-api-key", "invalid-ci-api-key"),)):
            with pytest.raises(grpc.RpcError) as error:
                stub.GetHealth(
                    analytics_pb2.HealthRequest(),
                    metadata=metadata,
                    timeout=5,
                )
            assert error.value.code() == grpc.StatusCode.UNAUTHENTICATED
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
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

    before = _prometheus_counter(metrics_url, "polars_batch_users_total")
    grpc_before = _prometheus_labeled_counter(
        metrics_url,
        "analytics_grpc_requests_total",
        {"method": "ProcessAnalyticsForUsers", "outcome": "success"},
    )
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
        # CI's migrated schema contains this fixture user ID but no activity
        # rows, so the Polars left joins must preserve the user and zero-fill
        # every aggregate when each source query returns no rows.
        assert summary.average_quiz_score == 0
        assert summary.total_study_minutes == 0
        assert summary.progress_records == 0
        assert summary.quiz_records == 0
        assert summary.study_days == 0
    finally:
        channel.close()

    assert _prometheus_counter(metrics_url, "polars_batch_users_total") >= (
        before + response.processed_users
    )
    assert _prometheus_labeled_counter(
        metrics_url,
        "analytics_grpc_requests_total",
        {"method": "ProcessAnalyticsForUsers", "outcome": "success"},
    ) >= grpc_before + 1


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_profile_data_reads_migrated_schema():
    """Profile aggregation must query the migrated tables for a real user."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_LINFA_TEST_USER_ID")
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        response = stub.GetUserDataForProfile(
            analytics_pb2.GetUserDataForProfileRequest(user_id=user_id),
            metadata=(("x-api-key", api_key),),
            timeout=10,
        )
    finally:
        channel.close()

    assert response.specialization == "Clinical Pharmacy"
    assert len(response.enrollments) == 1
    assert response.enrollments[0].status == "active"
    assert response.enrollments[0].course.title == "Rust Profile Fixture Course"
    assert len(response.quiz_attempts) == 1
    assert response.quiz_attempts[0].score == 81.5
    assert len(response.case_attempts) == 1
    assert response.case_attempts[0].score == 76.0
    assert len(response.learning_goals) == 1
    assert response.learning_goals[0].title == "Rust Profile Fixture Goal"
    assert len(response.path_progress) == 1
    path_progress = response.path_progress[0]
    assert path_progress.status == "in_progress"
    assert path_progress.overall_progress_percentage == 42.0
    assert path_progress.learning_path.title == "Rust Profile Fixture Path"
    assert path_progress.learning_path.difficulty == "intermediate"
    assert path_progress.learning_path.estimated_duration_weeks == 6
    assert path_progress.started_at.seconds > 0
    assert path_progress.completed_at.seconds > 0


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
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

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
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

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
def test_rust_analytics_burn_rejects_out_of_range_features():
    """Burn RPC must reject values outside the model feature schema."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_BURN_TEST_USER_ID")
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

    channel = grpc.insecure_channel(target)
    try:
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        with pytest.raises(grpc.RpcError) as error:
            stub.PredictBurnModel(
                analytics_pb2.PredictBurnRequest(
                    user_id=user_id,
                    features=[0.0, 100.1, 0.0, 0.5, 0.5, 0.5, 75.0, 0.5],
                ),
                metadata=(("x-api-key", api_key),),
                timeout=30,
            )
        assert error.value.code() == grpc.StatusCode.INVALID_ARGUMENT
    finally:
        channel.close()


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_burn_rejects_cross_learner_artifact():
    """The registry cannot route another learner's artifact to this RPC."""
    import psycopg2

    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_BURN_TEST_USER_ID")
    other_user_id = _required_env("RUST_ANALYTICS_BURN_VOLUME_ONLY_USER_ID")
    database_url = _required_env("DATABASE_URL")
    model_root = Path(_required_env("RUST_ANALYTICS_MODEL_DIR"))
    other_manifest = model_root / "logistic_regression" / other_user_id / "active.json"
    other_artifact = model_root / json.loads(other_manifest.read_bytes())["artifact_path"]
    other_metadata = json.loads(other_artifact.with_suffix(".json").read_bytes())
    assert other_metadata["model_id"] == other_user_id
    assert other_user_id != user_id

    with psycopg2.connect(database_url) as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                'SELECT path FROM ml_models WHERE id = %s AND "type" = %s AND is_active = TRUE',
                (user_id, "logistic_regression"),
            )
            row = cursor.fetchone()
    assert row is not None, "the fixture learner must have a registered Burn model"
    original_path = row[0]

    try:
        with psycopg2.connect(database_url) as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    'UPDATE ml_models SET path = %s WHERE id = %s AND "type" = %s AND is_active = TRUE',
                    (str(other_artifact), user_id, "logistic_regression"),
                )
                assert cursor.rowcount == 1

        grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()
        channel = grpc.insecure_channel(target)
        try:
            stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
            with pytest.raises(grpc.RpcError) as error:
                stub.PredictBurnModel(
                    analytics_pb2.PredictBurnRequest(
                        user_id=user_id,
                        features=[0.0] * 8,
                    ),
                    metadata=(("x-api-key", api_key),),
                    timeout=30,
                )
            assert error.value.code() == grpc.StatusCode.FAILED_PRECONDITION
            assert "different learner" in error.value.details()
        finally:
            channel.close()
    finally:
        with psycopg2.connect(database_url) as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    'UPDATE ml_models SET path = %s WHERE id = %s AND "type" = %s AND is_active = TRUE',
                    (original_path, user_id, "logistic_regression"),
                )
                assert cursor.rowcount == 1


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_burn_corrupt_sidecar_rejects_artifact():
    """Burn must refuse a modified artifact and expose the inference failure."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_BURN_TEST_USER_ID")
    metrics_url = _required_env("RUST_ANALYTICS_METRICS_URL")
    model_root = Path(_required_env("RUST_ANALYTICS_MODEL_DIR"))
    manifest_path = model_root / "logistic_regression" / user_id / "active.json"
    manifest = json.loads(manifest_path.read_bytes())
    artifact_path = model_root / manifest["artifact_path"]
    metadata_path = artifact_path.with_suffix(".json")
    original_metadata = metadata_path.read_bytes()
    metadata = json.loads(original_metadata)
    metadata["artifact_sha256"] = "0" * 64
    failures_before = _prometheus_counter(metrics_url, "burn_prediction_failure_total")
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

    channel = grpc.insecure_channel(target)
    try:
        metadata_path.write_text(json.dumps(metadata), encoding="utf-8")
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        with pytest.raises(grpc.RpcError) as error:
            stub.PredictBurnModel(
                analytics_pb2.PredictBurnRequest(user_id=user_id, features=[0.0] * 8),
                metadata=(("x-api-key", api_key),),
                timeout=30,
            )
        assert error.value.code() == grpc.StatusCode.FAILED_PRECONDITION
    finally:
        try:
            metadata_path.write_bytes(original_metadata)
        finally:
            channel.close()

    assert _prometheus_counter(metrics_url, "burn_prediction_failure_total") >= (
        failures_before + 1
    )


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_burn_uses_volume_manifest_without_registry_row():
    """The model-volume pointer must survive a missing active DB row."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_BURN_VOLUME_ONLY_USER_ID")
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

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
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

    before = _prometheus_counter(metrics_url, "linfa_prediction_total")
    blended_before = _prometheus_counter(metrics_url, "linfa_prediction_blended_total")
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
    assert _prometheus_counter(metrics_url, "linfa_prediction_blended_total") > blended_before


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_linfa_corrupt_sidecar_falls_back():
    """A checksum mismatch must preserve the gRPC prediction via BKT/history."""
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    user_id = _required_env("RUST_ANALYTICS_LINFA_TEST_USER_ID")
    metrics_url = _required_env("RUST_ANALYTICS_METRICS_URL")
    artifact_path = _linfa_active_artifact_path()
    metadata_path = artifact_path.with_suffix(".metadata.json")
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

    original_metadata = metadata_path.read_bytes()
    metadata = json.loads(original_metadata)
    metadata["artifact_sha256"] = "0" * 64
    corrupted_metadata = json.dumps(metadata).encode("utf-8")
    failures_before = _prometheus_counter(metrics_url, "linfa_failure_total")
    fallbacks_before = _prometheus_counter(metrics_url, "linfa_fallback_total")

    channel = grpc.insecure_channel(target)
    try:
        metadata_path.write_bytes(corrupted_metadata)
        stub = analytics_pb2_grpc.AnalyticsServiceStub(channel)
        response = stub.PredictPerformance(
            analytics_pb2.PredictPerformanceRequest(
                user_id=user_id,
                skill_id="ci-linfa-corrupt-sidecar-skill",
            ),
            metadata=(("x-api-key", api_key),),
            timeout=30,
        )
        assert 0.0 <= response.score <= 1.0
    finally:
        try:
            metadata_path.write_bytes(original_metadata)
        finally:
            channel.close()

    assert _prometheus_counter(metrics_url, "linfa_failure_total") >= failures_before + 1
    assert _prometheus_counter(metrics_url, "linfa_fallback_total") >= fallbacks_before + 1


@pytest.mark.integration
@pytest.mark.grpc
def test_rust_analytics_cannot_update_authoritative_quiz_attempts():
    target = _rust_grpc_target()
    api_key = _required_env("RUST_ANALYTICS_API_KEY")
    grpc, analytics_pb2, analytics_pb2_grpc = _grpc_modules()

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
    assert "rust_analytics_linfa_enabled" in response.text
    assert "rust_analytics_linfa_artifact_available" in response.text
    assert "rust_analytics_burn_volume_active_models" in response.text
    assert "rust_analytics_burn_invalid_active_models" in response.text


@pytest.mark.integration
@pytest.mark.http
def test_rust_analytics_legacy_business_http_routes_are_disabled_by_default():
    requests = _required_module("requests")
    base_url = _required_env("RUST_ANALYTICS_URL").rstrip("/") + "/"
    api_key = _required_env("RUST_ANALYTICS_API_KEY")

    response = requests.post(
        urljoin(base_url, "train_model"),
        headers={"x-api-key": api_key},
        timeout=10,
    )
    assert response.status_code == 404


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
    requests = _required_module("requests")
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
    requests = _required_module("requests")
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
    requests = _required_module("requests")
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
    requests = _required_module("requests")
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
