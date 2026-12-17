//! Structured process logging for the analytics service.

use std::io;
use tracing_subscriber::filter::EnvFilter;

fn parse_filter(value: Option<&str>) -> io::Result<EnvFilter> {
    match value {
        Some(value) => EnvFilter::try_new(value).map_err(|error| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("RUST_LOG contains an invalid filter directive: {error}"),
            )
        }),
        None => Ok(EnvFilter::new("info")),
    }
}

/// Install the process-wide JSON tracing subscriber.
///
/// `RUST_LOG` controls filtering; invalid directives are rejected at startup so
/// a deployment cannot silently start with an unexpected logging policy.
pub fn init() -> io::Result<()> {
    let filter = match std::env::var("RUST_LOG") {
        Ok(value) => Some(value),
        Err(std::env::VarError::NotPresent) => None,
        Err(error) => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("RUST_LOG is not valid Unicode: {error}"),
            ));
        }
    };
    let filter = parse_filter(filter.as_deref())?;

    tracing_subscriber::fmt()
        .json()
        .with_span_events(tracing_subscriber::fmt::format::FmtSpan::CLOSE)
        .with_env_filter(filter)
        .try_init()
        .map_err(|error| io::Error::other(format!("Failed to initialize tracing: {error}")))
}

#[cfg(test)]
mod tests {
    use super::parse_filter;

    #[test]
    fn logging_filter_defaults_to_info_and_rejects_invalid_directives() {
        assert!(parse_filter(None).is_ok());
        assert!(parse_filter(Some("rust_analytics=debug,info")).is_ok());
        assert!(parse_filter(Some("info[broken")).is_err());
    }
}
