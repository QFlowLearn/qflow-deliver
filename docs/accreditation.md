# Accreditation register

Open **Institution → Accreditation** and select the program cohort. An institution administrator, tenant assessment manager or delegated program approver chairs the review. Use **Committee access** with institutional account IDs to grant contributor access for mapping, linking and submitting changes, or reader access to published indexes. Revoke access in the same panel. Existing chair authority is managed through institutional grants.

## Set up the review

Choose the framework edition, source reference, effective dates, committee, coordinator, deadline and target. Enter checkpoints in increasing order, such as `2025-12-31,2026-12-31`. The last checkpoint defines the current evidence requirements. Earlier checkpoints supply historical measurements.

Paste tab-separated rows from the template. Keep the headings. Use a comma to require several evidence types or list several predecessor codes. Each required type must be satisfied independently.

```tsv
Code	Parent	Requirement	Evidence	Previous
DATA		Interpret unfamiliar data	Attainment
DATA.1	DATA	Explain a graph	Report,Document
CAL		Faculty calibration minutes	Document
```

Preview the hierarchy and changes before approval. For another edition, start a new cycle and select its predecessor. An unchanged code defaults to its own predecessor. To split DATA into GRAPH and TABLE, put DATA in the Previous column of both new rows. Check the proposed crosswalk and record the rationale. Prior links are candidates. Their approvals stay in the original cycle. Select the earlier cycle to inspect its approved framework, dated history and archive.

## Review a requirement

Select its code. Map the precise course, competency or document code and edition, then explain the relationship. Record taught and assessed coverage independently. Coverage alone cannot close a requirement.

Link evidence to a checkpoint. Attainment comes from an [approved annual packet](annual-review.md), Report from an approved assessment report, and Competency and Follow-up from archived competency evidence. For documents, use an institutional record ID or permanent HTTPS reference with an edition and expiry. Keep private information out of external references. The chair reviews each link. A suppressed result has no usable score.

Only one approved attainment measurement per checkpoint counts. Each annual period counts eligible students once using its published method. Separate course counts are never added. Different competency editions, thresholds, exclusions or attempt policies prevent a trend. A carried link needs a new baseline for comparison.

For 72 of 100 against 80%, record a finding, name an owner, describe the two planned labs and state how and when to remeasure. Submit the change for review. The chair can return it or confirm implementation. Review the next result separately. At 84 of 105 the target is met. The eight-point change does not establish causation. Monitor if the evidence is delayed. If a correction replaces the packet with 83 of 105, the original decision remains in history and the register flags it for review. Target comparisons use the counts before rounding.

## Release a copy

Review the framework wording, optional external summaries and links marked External before publishing. Each ZIP has a linked HTML index, tagged PDF, CSV, permitted evidence excerpts and a receipt for withheld or missing items. The excerpts preserve source identifiers and editions. Retrieve original packets through their own authorized workflows. Internal rationale, member IDs, learner records and advising notes stay out of the copy.

Each download checks current access, reporting restrictions and reference expiry. If an old edition is blocked, publish a new index with restricted material withheld. An already downloaded file cannot be recalled. Committee decisions do not confer accreditation.
