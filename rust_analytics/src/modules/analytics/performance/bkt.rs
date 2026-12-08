use serde::{Deserialize, Serialize};

// BKTParams holds the parameters for the Bayesian Knowledge Tracing model.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct BKTParams {
    /// p_init: The prior probability of the student knowing the skill.
    pub p_init: f64,
    /// p_slip: The probability of the student making a mistake on a question
    /// even if they know the skill.
    pub p_slip: f64,
    /// p_guess: The probability of the student guessing the correct answer
    /// even if they don't know the skill.
    pub p_guess: f64,
    /// p_transit: The probability of the student transitioning from not knowing
    /// the skill to knowing it after an opportunity to learn.
    pub p_transit: f64,
}

impl Default for BKTParams {
    /// Provides default, commonly used values for BKT parameters.
    fn default() -> Self {
        Self {
            p_init: 0.4,     // Initial knowledge probability
            p_slip: 0.1,     // Probability of slipping
            p_guess: 0.2,    // Probability of guessing
            p_transit: 0.15, // Probability of learning
        }
    }
}

impl BKTParams {
    /// Ensure probabilities are meaningful and the correct/incorrect evidence is
    /// identifiable (a learner who knows the skill should outperform guessing).
    pub fn validate(&self) -> Result<(), String> {
        for (name, value) in [
            ("p_init", self.p_init),
            ("p_slip", self.p_slip),
            ("p_guess", self.p_guess),
            ("p_transit", self.p_transit),
        ] {
            if !value.is_finite() || !(0.0..=1.0).contains(&value) {
                return Err(format!("{name} must be a finite probability in [0, 1]"));
            }
        }
        if self.p_slip + self.p_guess >= 1.0 {
            return Err("p_slip + p_guess must be less than 1".to_string());
        }
        Ok(())
    }
}

/// Updates the probability of a student knowing a skill based on their answer.
///
/// # Arguments
///
/// * `p_known_prev` - The previous probability of the student knowing the skill.
/// * `is_correct` - Whether the student's answer was correct.
/// * `params` - The BKT model parameters.
///
/// # Returns
///
/// The updated probability of the student knowing the skill.
pub fn update_p_known(
    p_known_prev: f64,
    is_correct: bool,
    params: &BKTParams,
) -> Result<f64, String> {
    params.validate()?;
    if !p_known_prev.is_finite() || !(0.0..=1.0).contains(&p_known_prev) {
        return Err("p_known_prev must be a finite probability in [0, 1]".to_string());
    }
    let p_slip = params.p_slip;
    let p_guess = params.p_guess;
    let p_transit = params.p_transit;

    let p_known_cond = if is_correct {
        // If the answer is correct, update based on slip.
        let numerator = p_known_prev * (1.0 - p_slip);
        let evidence = numerator + (1.0 - p_known_prev) * p_guess;
        if evidence == 0.0 {
            p_known_prev
        } else {
            numerator / evidence
        }
    } else {
        // If the answer is incorrect, update based on guess.
        let numerator = p_known_prev * p_slip;
        let evidence = numerator + (1.0 - p_known_prev) * (1.0 - p_guess);
        if evidence == 0.0 {
            p_known_prev
        } else {
            numerator / evidence
        }
    };

    // Apply the transit probability (learning).
    Ok(p_known_cond + (1.0 - p_known_cond) * p_transit)
}

pub fn predict_next_correct(p_known: f64, params: &BKTParams) -> Result<f64, String> {
    params.validate()?;
    if !p_known.is_finite() || !(0.0..=1.0).contains(&p_known) {
        return Err("p_known must be a finite probability in [0, 1]".to_string());
    }
    Ok(p_known * (1.0 - params.p_slip) + (1.0 - p_known) * params.p_guess)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn next_answer_probability_depends_on_estimated_knowledge() {
        let params = BKTParams::default();
        let low_knowledge = predict_next_correct(0.0, &params).unwrap();
        let high_knowledge = predict_next_correct(1.0, &params).unwrap();

        assert!((low_knowledge - params.p_guess).abs() < f64::EPSILON);
        assert!((high_knowledge - (1.0 - params.p_slip)).abs() < f64::EPSILON);
        assert!(high_knowledge > low_knowledge);
    }

    #[test]
    fn mastery_estimate_matches_shared_student_evidence() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../../shared_fixtures/learning-activity-history.json"
        ))
        .expect("shared learning activity fixture must be valid JSON");
        let mastery = &fixture["mastery"];
        let mut p_known = mastery["initialPKnown"].as_f64().unwrap();
        for evidence in mastery["evidence"].as_array().unwrap() {
            p_known = update_p_known(p_known, evidence.as_bool().unwrap(), &BKTParams::default())
                .unwrap();
        }
        let expected = mastery["expectedPKnown"].as_f64().unwrap();
        assert!((p_known - expected).abs() < 1e-12);
    }
}
