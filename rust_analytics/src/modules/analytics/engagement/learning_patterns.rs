use polars::prelude::*;

#[derive(Debug, serde::Serialize)]
pub struct LearningPatterns {
    pub average_study_time: f64,
    pub study_consistency: f64,
    pub preferred_study_days: Vec<String>,
    pub quiz_accuracy: f64,
    /// This service has no validated learning-style instrument; unknown is
    /// more accurate than assigning a random style.
    pub learning_style: String,
    pub topic_preferences: Vec<String>,
}

pub fn analyze_learning_patterns(
    study_df: &DataFrame,
    quizzes_df: &DataFrame,
) -> Result<LearningPatterns, PolarsError> {
    let minutes = study_df
        .column("minutes")?
        .cast(&DataType::Float64)?;
    let minutes = minutes.f64()?;
    let avg_study_time = minutes.mean().unwrap_or(0.0);
    let consistency = if minutes.len() > 1 {
        minutes.std(0).unwrap_or(0.0)
    } else {
        0.0
    };

    let quiz_scores = quizzes_df
        .column("score")?
        .cast(&DataType::Float64)?;
    let quiz_accuracy = quiz_scores.f64()?.mean().unwrap_or(0.0);

    Ok(LearningPatterns {
        average_study_time: avg_study_time,
        study_consistency: consistency,
        // The current caller does not provide dated study records or topic IDs.
        preferred_study_days: Vec::new(),
        quiz_accuracy,
        learning_style: "unknown".to_string(),
        topic_preferences: Vec::new(),
    })
}
