PDF Extraction Script
======================
This script extracts unit/topic headings from a PDF and writes a skeleton JSON file you can use to generate seeds.

PPA 511 course seed
-------------------
Run from `backend` after the Aaron Rono user seed and R2/database environment are configured:

```bash
pnpm seed:ppa511
```

The default seed stores Google Drive references only; it does not upload files. To attach app-storage copies of the eight approved PPA-511 PDFs, stage only those files in one local directory (exclude `PPA511 CAT 1.pdf`) and run:

```bash
pnpm seed:ppa511 --upload-files "C:\path\to\approved-ppa511-pdfs"
```

This verifies the expected under-review course and draft materials, uploads or reuses hash-addressed R2 objects, and attaches them to the existing draft material records. It preserves the Drive source as provenance, but switches delivery to app storage. The command is idempotent and does not publish the course or materials. Re-running the default seed preserves those file attachments.

The following maintenance sequence applies only when using Drive embeds. Do not run it after `--upload-files`, which intentionally keeps app-storage copies:

```bash
pnpm seed:ppa511:preflight
pnpm seed:ppa511:expand-topic-quizzes
pnpm seed:ppa511:link-drive-viewers
pnpm seed:ppa511:verify
pnpm seed:ppa511:remove-r2-duplicates
pnpm seed:ppa511:verify
```

In Drive-embed mode, the eight approved PDFs are shown in an embedded Google Drive preview; the app records material opens, active study time, and manual completion, but Drive embeds do not expose page-level reading data. `seed:ppa511:remove-r2-duplicates` deletes only the eight known legacy PPA-511 R2 objects and their dedicated file rows after confirming the published course and Drive references; it does not delete the Drive originals or course materials. The seed deliberately excludes `PPA511 CAT 1.pdf` because the submitted assignment contains student-identifying information. The publish-simulation command removes user-facing test labels but keeps instructor review pending; it is not academic or production clearance. Test data cleanup before launch is not automatic.

`seed:ppa511:expand-topic-quizzes` safely adds the seed's missing topic questions to the existing published course without rerunning the full seeder. It also updates each topic's configured quiz-question count and creates a flashcard for each question. Run `seed:ppa511:verify` afterward to review the per-topic counts.

Usage
-----
1. Place your PDF in the `backend/seed-data/pdfs` folder (create it if it doesn't exist).
2. Run:

```bash
node scripts/extract_pdf_topics.js seed-data/pdfs/your-biochem.pdf prisma/seeds/biochem-extract.json
```

3. Inspect the generated `prisma/seeds/biochem-extract.json` and modify it to match your desired seed structure.

Converting extractor JSON to seed-ready format
--------------------------------------------
- After you’ve cleaned up the extractor JSON, run:

```bash
pnpm convert:extract backend/prisma/seeds/biochem-textbook-extract.json
```

This will produce a file alongside the extractor file ending with `.converted.json` which contains `units` and `topics` shaped for the seed script to merge (order and duration defaults added). Set env var `MERGE_EXTRACT_FILE` pointing to the converted JSON before running the seed.

Uploading local PDF files to S3 (optional)
----------------------------------------
If you have an S3 bucket and want to link real files to seeded materials, run the uploader script after placing PDF files in `backend/seed-data/pdfs`:

```bash
S3_BUCKET=your-bucket pnpm backend:upload-files backend/seed-data/pdfs
```

The uploader creates `backend/prisma/seeds/file-mappings.json` which the seeder will read to attach S3 URLs and file IDs to seeded materials.

Notes
-----
- This script uses simple heuristics and won't perfectly parse all PDFs. It’s a starting point — manual cleanup is expected.
- The output JSON is meant to be merged into `prisma/seeds/courses.seed.ts` or used as a separate seed that you can `require` in your seeds.
