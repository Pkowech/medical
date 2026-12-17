use once_cell::sync::Lazy;
use prometheus::{Encoder, GaugeVec, IntCounter, IntCounterVec, Opts, Registry, TextEncoder};
// use std::collections::HashMap; // Not used

static REGISTRY: Lazy<Registry> = Lazy::new(Registry::new);

static BKT_GAPS_DERIVED: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "bkt_gaps_derived_total",
        "Number of times BKT gaps were used to derive recommendations",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static BKT_UPDATE_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "bkt_update_total",
        "Total number of BKT updates performed",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static BKT_UPDATE_IMPROVEMENT_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "bkt_update_improvement_total",
        "Number of BKT updates where p_known increased",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static ADAPTIVE_QUESTION_SELECTED: Lazy<IntCounterVec> = Lazy::new(|| {
    let c = IntCounterVec::new(
        Opts::new(
            "adaptive_question_selected_total",
            "Adaptive questions selected count",
        ),
        &["topic"],
    )
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static LINFA_PREDICTION_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "linfa_prediction_total",
        "Total number of Linfa predictions performed",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static LINFA_PREDICTION_BLENDED_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "linfa_prediction_blended_total",
        "Linfa predictions that contributed to the returned performance score",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static LINFA_FAILURE_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "linfa_failure_total",
        "Linfa prediction failures (errors)",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static LINFA_FALLBACK_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "linfa_fallback_total",
        "Performance predictions that used BKT/history because Linfa was unavailable",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static BURN_PREDICTION_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "burn_prediction_total",
        "Successful logistic model inferences executed by the Burn backend",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static BURN_FAILURE_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "burn_prediction_failure_total",
        "Burn model inference requests that failed",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

static POLARS_BATCH_USERS_TOTAL: Lazy<IntCounter> = Lazy::new(|| {
    let c = IntCounter::with_opts(Opts::new(
        "polars_batch_users_total",
        "User records successfully processed by the Polars batch path",
    ))
    .unwrap();
    REGISTRY.register(Box::new(c.clone())).unwrap();
    c
});

/// Increment counters and return current metrics text for scrape exposure.
pub fn inc_bkt_gaps_derived() {
    BKT_GAPS_DERIVED.inc();
}

pub fn inc_bkt_update(improved: bool) {
    BKT_UPDATE_TOTAL.inc();
    if improved {
        BKT_UPDATE_IMPROVEMENT_TOTAL.inc();
    }
}

pub fn inc_adaptive_question_selected(topic: &str) {
    ADAPTIVE_QUESTION_SELECTED.with_label_values(&[topic]).inc();
}

pub fn inc_linfa_prediction() {
    LINFA_PREDICTION_TOTAL.inc();
}

pub fn inc_linfa_prediction_blended() {
    LINFA_PREDICTION_BLENDED_TOTAL.inc();
}

pub fn inc_linfa_failure() {
    LINFA_FAILURE_TOTAL.inc();
}

pub fn inc_linfa_fallback() {
    LINFA_FALLBACK_TOTAL.inc();
}

pub fn inc_burn_prediction() {
    BURN_PREDICTION_TOTAL.inc();
}

pub fn inc_burn_failure() {
    BURN_FAILURE_TOTAL.inc();
}

pub fn inc_polars_batch_users(count: u64) {
    POLARS_BATCH_USERS_TOTAL.inc_by(count);
}

// GaugeVec to track aggregated BKT skill average p_known values per skill
static BKT_SKILL_AVG: Lazy<GaugeVec> = Lazy::new(|| {
    let g = GaugeVec::new(
        Opts::new(
            "bkt_skill_average_p_known",
            "Average p_known per skill as tracked by BKT",
        ),
        &["skill"],
    )
    .unwrap();
    REGISTRY.register(Box::new(g.clone())).unwrap();
    g
});

pub fn set_bkt_skill_avg(skill: &str, value: f64) {
    BKT_SKILL_AVG.with_label_values(&[skill]).set(value);
}

pub fn gather_metrics() -> String {
    // Register every series on the first scrape, including zero-valued model
    // counters. Otherwise Prometheus cannot distinguish an idle model from a
    // metric that was never exposed.
    Lazy::force(&BKT_GAPS_DERIVED);
    Lazy::force(&BKT_UPDATE_TOTAL);
    Lazy::force(&BKT_UPDATE_IMPROVEMENT_TOTAL);
    Lazy::force(&ADAPTIVE_QUESTION_SELECTED);
    Lazy::force(&LINFA_PREDICTION_TOTAL);
    Lazy::force(&LINFA_PREDICTION_BLENDED_TOTAL);
    Lazy::force(&LINFA_FAILURE_TOTAL);
    Lazy::force(&LINFA_FALLBACK_TOTAL);
    Lazy::force(&BURN_PREDICTION_TOTAL);
    Lazy::force(&BURN_FAILURE_TOTAL);
    Lazy::force(&POLARS_BATCH_USERS_TOTAL);
    Lazy::force(&BKT_SKILL_AVG);

    let encoder = TextEncoder::new();
    let metric_families = REGISTRY.gather();
    let mut buffer = Vec::new();
    encoder.encode(&metric_families, &mut buffer).unwrap();
    String::from_utf8(buffer).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_metrics_increment_and_gather() {
        inc_bkt_gaps_derived();
        inc_bkt_update(true);
        inc_adaptive_question_selected("anatomy");
        inc_linfa_prediction();
        inc_linfa_prediction_blended();
        inc_linfa_failure();
        inc_linfa_fallback();
        inc_burn_prediction();
        inc_burn_failure();
        inc_polars_batch_users(2);
        let out = gather_metrics();
        assert!(out.contains("bkt_gaps_derived_total"));
        assert!(out.contains("bkt_update_total"));
        assert!(out.contains("adaptive_question_selected_total"));
        assert!(out.contains("linfa_prediction_total"));
        assert!(out.contains("linfa_prediction_blended_total"));
        assert!(out.contains("linfa_fallback_total"));
        assert!(out.contains("burn_prediction_total"));
        assert!(out.contains("polars_batch_users_total"));
    }

    #[test]
    fn test_first_scrape_exposes_idle_model_series() {
        let out = gather_metrics();
        assert!(out.contains("linfa_prediction_total"));
        assert!(out.contains("linfa_prediction_blended_total"));
        assert!(out.contains("linfa_failure_total"));
        assert!(out.contains("linfa_fallback_total"));
        assert!(out.contains("burn_prediction_total"));
        assert!(out.contains("burn_prediction_failure_total"));
        assert!(out.contains("polars_batch_users_total"));
    }
}
