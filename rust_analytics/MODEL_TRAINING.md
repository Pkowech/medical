# Analytics model training

The HTTP service does not train models. `/train_model` and the two UCI benchmark routes return `410 Gone`; requests cannot trigger CPU work, download public datasets, or replace a live artifact.

## Train, evaluate, and promote

Prepare a headerless CSV with eight finite numeric features followed by a binary label (`0` or `1`) on each row. The dataset must have at least ten rows and both classes. Set `DATABASE_URL` to the service database, then run from `rust_analytics`:

```sh
cargo run --release --bin train_model -- <user-uuid> <dataset.csv>
```

The pipeline hashes the input CSV, uses a seeded, stratified 80/20 holdout (seed `42`), trains logistic regression on the training split only, and records validation accuracy, majority-class baseline accuracy, log loss, and the prior active artifact in JSON metadata. Versioned model files are stored under `models/burn/<user-uuid>/`. Candidates promote only when they meet or beat the majority-class baseline. Promotion switches the active `ml_models` registry row to the versioned artifact path; if the registry update fails, the active row remains unchanged.

To roll back, select the previous version from that metadata and run:

```powershell
cargo run --release --bin train_model -- rollback <user-uuid> <version>
```

Keep the versioned candidate directory, input CSV, and metadata with the deployment so the data hash, split, seed, metrics, and exact artifact can be audited. Preserve the `models` directory on a persistent volume in production.

## Model choice

Linfa's validated linear regression path remains the classical baseline for continuous performance predictions. The current logistic model is a small classical binary classifier. Burn is not used for training or inference: the existing Burn module was only an unused example layer, so a neural dependency should be added only after an offline comparison shows a material validation improvement and there is an operational owner for it.
