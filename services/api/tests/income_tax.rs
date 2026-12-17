//! Income tax and provisional tax worked by hand, for a sole trader not registered for GST whose
//! customer withholds 10% (a schedular payment), with a 31 March balance date:
//!
//! FY2025 (1 Apr 2024 – 31 Mar 2025, the 2024-25 composite rates): $100,000 invoiced and paid with
//! $10,000 withheld; $10,000 of deductible expenses and a $500 penalty (not deductible). Taxable
//! income $90,000; tax 1,470 + 205.12 + 5,670 + 1,190.20 + 4,950 + 2,510.19 + 3,927 = $19,922.51;
//! RIT $9,922.51, due 9 February 2026 (the 7th is a Saturday).
//!
//! FY2026 (rates from 1 April 2025): $60,000 with $6,000 withheld. Tax 1,638 + 6,632.50 + 1,950 =
//! $10,220.50; RIT $4,220.50. Provisional tax (FY2025's RIT over $5,000): $9,922.51 × 1.05 =
//! $10,418.63, in whole dollars $10,418, in three instalments of whole dollars as myIR shows them,
//! the leftover dollars last: $3,472 on 28 August 2025, $3,473 on 15 January 2026 and $3,473 on
//! 7 May 2026. Terminal tax: 4,220.50 − 10,418 = a $6,197.50 refund.

mod common;

use axum::http::StatusCode;
use common::{TestApp, TestUser};
use serde_json::{Value, json};

struct Books {
    app: TestApp,
    user: TestUser,
    base: String,
}

impl Books {
    async fn new(prefix: &str) -> Self {
        let app = TestApp::new().await;
        let user = app.register(prefix).await;
        let created = app
            .post(
                "/api/v1/businesses",
                &user.auth(),
                json!({ "name": format!("{prefix} Ltd"), "reporting_basis": "accrual", "complete_onboarding": true }),
            )
            .await;
        assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);
        let base = format!(
            "/api/v1/businesses/{}",
            created.body["id"].as_str().expect("id")
        );
        Self { app, user, base }
    }

    async fn ok(&self, method: &str, path: &str, body: Value) -> Value {
        let path = format!("{}{path}", self.base);
        let response = match method {
            "GET" => self.app.get(&path, &self.user.auth()).await,
            _ => self.app.post(&path, &self.user.auth(), body).await,
        };
        assert!(
            response.status.is_success(),
            "{method} {path}: {} {}",
            response.status,
            response.body
        );
        response.body
    }

    async fn paid_invoice(&self, customer: &Value, date: &str, dollars: i64, withheld: i64) {
        let draft = self
            .ok(
                "POST",
                "/invoices",
                json!({ "customer_id": customer["id"], "issue_date": date, "due_date": date,
                        "lines": [{ "description": "Contract work", "quantity": "1", "unit_price": dollars * 100, "tax_treatment": "no_gst" }] }),
            )
            .await;
        let id = draft["id"].as_str().expect("id");
        self.ok("POST", &format!("/invoices/{id}/issue"), json!({}))
            .await;
        self.ok(
            "POST",
            &format!("/invoices/{id}/payments"),
            json!({ "payment_date": date, "amount": dollars * 100, "withholding_tax": withheld * 100, "method": "bank_transfer" }),
        )
        .await;
    }

    async fn expense(&self, category: &Value, date: &str, dollars: i64) {
        self.ok(
            "POST",
            "/expenses",
            json!({ "expense_date": date, "supplier": "Supplier", "category_id": category["id"], "gross_amount": dollars * 100,
                    "gst_treatment": "no_gst", "payment_method": "business_account", "classification": "business" }),
        )
        .await;
    }
}

fn year<'a>(tax: &'a Value, label: &str) -> &'a Value {
    tax["years"]
        .as_array()
        .expect("years")
        .iter()
        .find(|y| y["label"] == label)
        .unwrap_or_else(|| panic!("no {label}: {tax}"))
}

#[tokio::test]
async fn income_tax_provisional_tax_and_terminal_tax_by_year() {
    let b = Books::new("income-tax").await;
    let customer = b
        .ok("POST", "/customers", json!({ "name": "Agency" }))
        .await;
    let categories = b.ok("GET", "/expense-categories", json!(null)).await;
    let deductible = categories[0].clone();
    let penalties = b
        .ok(
            "POST",
            "/expense-categories",
            json!({ "name": "IRD penalties", "non_deductible": true }),
        )
        .await;
    b.paid_invoice(&customer, "2024-06-20", 100_000, 10_000)
        .await;
    b.expense(&deductible, "2024-07-01", 10_000).await;
    b.expense(&penalties, "2024-08-01", 500).await;
    b.paid_invoice(&customer, "2025-05-20", 60_000, 6_000).await;

    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    assert_eq!(tax["basis"], "accrual");
    assert_eq!(
        tax["years"][0]["label"], "FY2027",
        "newest first, up to the current year"
    );

    let fy25 = year(&tax, "FY2025");
    assert_eq!(
        (
            &fy25["income"],
            &fy25["deductible_expenses"],
            &fy25["taxable_income"]
        ),
        (&json!(10_000_000), &json!(1_000_000), &json!(9_000_000)),
        "the penalty doesn't reduce taxable income"
    );
    assert_eq!(fy25["income_tax"], 1_992_251);
    assert_eq!(fy25["withholding_tax"], 1_000_000);
    assert_eq!(fy25["residual_income_tax"], 992_251);
    assert_eq!(fy25["provisional_tax"], Value::Null, "no year before it");
    assert_eq!(
        fy25["payments"],
        json!([{ "kind": "terminal", "label": "Terminal tax", "due_date": "2026-02-09", "amount": 992_251,
                 "settled": 0, "outstanding": 992_251, "status": "overdue" }])
    );

    let fy26 = year(&tax, "FY2026");
    assert_eq!(fy26["income_tax"], 1_022_050);
    assert_eq!(fy26["residual_income_tax"], 422_050);
    assert_eq!(fy26["provisional_tax"], 1_041_800);
    let payments = fy26["payments"].as_array().expect("payments");
    let summary: Vec<(String, String, i64)> = payments
        .iter()
        .map(|p| {
            (
                p["label"].as_str().unwrap_or_default().to_owned(),
                p["due_date"].as_str().unwrap_or_default().to_owned(),
                p["amount"].as_i64().unwrap_or_default(),
            )
        })
        .collect();
    assert_eq!(
        summary,
        [
            ("Instalment 1 of 3".into(), "2025-08-28".into(), 347_200),
            ("Instalment 2 of 3".into(), "2026-01-15".into(), 347_300),
            ("Instalment 3 of 3".into(), "2026-05-07".into(), 347_300),
            ("Refund".into(), "2027-02-09".into(), -619_750),
        ]
    );
    assert_eq!(payments[3]["status"], "refund_due");
    assert_eq!(
        year(&tax, "FY2027")["provisional_tax"],
        Value::Null,
        "FY2026's RIT was under $5,000"
    );

    // Paying everything due: payments settle the oldest due date first.
    b.ok(
        "POST",
        "/cash-movements",
        json!({ "kind": "income_tax_payment", "movement_date": "2026-02-05", "amount": 2_034_051, "description": "Income tax" }),
    )
    .await;
    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    assert_eq!(tax["overdue"], 0);
    assert!(
        year(&tax, "FY2026")["payments"]
            .as_array()
            .expect("payments")[..3]
            .iter()
            .all(|p| p["status"] == "paid")
    );
    assert_eq!(year(&tax, "FY2025")["payments"][0]["status"], "paid");
    assert_eq!(tax["refunds_due"], 619_750);
    assert_eq!(tax["credit"], 0);
}

fn payments(year: &Value) -> Vec<(String, String, i64)> {
    year["payments"]
        .as_array()
        .expect("payments")
        .iter()
        .map(|p| {
            (
                p["label"].as_str().unwrap_or_default().to_owned(),
                p["due_date"].as_str().unwrap_or_default().to_owned(),
                p["amount"].as_i64().unwrap_or_default(),
            )
        })
        .collect()
}

/// IRD's own figures, as myIR shows them, replace Solo's estimates (the same made-up books as above:
/// Solo estimates FY2025's RIT at $9,922.51 and FY2026's at $4,220.50):
///
/// - FY2025: IRD set $6,000 of provisional tax ($2,000 × 3) and assessed RIT at $10,500 (the return
///   included interest), with a $45 late filing penalty: terminal tax 10,500 − 6,000 + 45 = $4,545.
/// - FY2026 by the standard option from IRD's RIT: $10,500 × 1.05 = $11,025 ($3,675 × 3); terminal
///   4,220.50 − 11,025 = a $6,804.50 refund.
/// - Then IRD's FY2026 figures: provisional $10,637 ($3,545, $3,546, $3,546), RIT $6,000.12 and a
///   $120 credit transferred in: 6,000.12 − 10,637 − 120 = a $4,756.88 refund; FY2027's provisional
///   tax follows: $6,000.12 × 1.05 = $6,300 ($2,100 × 3).
#[tokio::test]
async fn irds_figures_replace_the_estimates() {
    let b = Books::new("income-tax-ird").await;
    let customer = b
        .ok("POST", "/customers", json!({ "name": "Agency" }))
        .await;
    let categories = b.ok("GET", "/expense-categories", json!(null)).await;
    let penalties = b
        .ok(
            "POST",
            "/expense-categories",
            json!({ "name": "IRD penalties", "non_deductible": true }),
        )
        .await;
    b.paid_invoice(&customer, "2024-06-20", 100_000, 10_000)
        .await;
    b.expense(&categories[0], "2024-07-01", 10_000).await;
    b.expense(&penalties, "2024-08-01", 500).await;
    b.paid_invoice(&customer, "2025-05-20", 60_000, 6_000).await;
    let figures = format!("{}/income-tax/ird-figures", b.base);
    let auth = b.user.auth();
    let put = |body: Value| b.app.put(&figures, &auth, body);

    // Validation: a year end, this year or earlier, and sensible amounts.
    for (body, field) in [
        (
            json!({ "year_end": "2025-03-30", "provisional_tax": 600_000 }),
            "year_end",
        ),
        (
            json!({ "year_end": "2099-03-31", "provisional_tax": 600_000 }),
            "year_end",
        ),
        (
            json!({ "year_end": "2025-03-31", "provisional_tax": -1 }),
            "provisional_tax",
        ),
        (
            json!({ "year_end": "2025-03-31", "residual_income_tax": 20_000_000_000_i64 }),
            "residual_income_tax",
        ),
        (
            json!({ "year_end": "2025-03-31", "other_charges": -20_000_000_000_i64 }),
            "other_charges",
        ),
        (
            json!({ "year_end": "2025-03-31", "notes": "x".repeat(1001) }),
            "notes",
        ),
    ] {
        let response = put(body.clone()).await;
        assert_eq!(response.status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert!(
            response.field_error(field).is_some(),
            "{field}: {}",
            response.body
        );
    }

    let saved = put(
        json!({ "year_end": "2025-03-31", "provisional_tax": 600_000,
                            "residual_income_tax": 1_050_000, "other_charges": 4_500,
                            "notes": "Late filing penalty" }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(saved.body["provisional_tax"], 600_000);
    assert_eq!(saved.body["other_charges"], 4_500);

    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    let fy25 = year(&tax, "FY2025");
    assert_eq!(
        fy25["residual_income_tax"], 992_251,
        "Solo's estimate is kept"
    );
    assert_eq!(fy25["ird"]["residual_income_tax"], 1_050_000);
    assert_eq!(fy25["ird"]["notes"], "Late filing penalty");
    assert_eq!(fy25["provisional_tax"], 600_000);
    assert_eq!(
        payments(fy25),
        [
            ("Instalment 1 of 3".into(), "2024-08-28".into(), 200_000),
            ("Instalment 2 of 3".into(), "2025-01-15".into(), 200_000),
            ("Instalment 3 of 3".into(), "2025-05-07".into(), 200_000),
            ("Terminal tax".into(), "2026-02-09".into(), 454_500),
        ]
    );
    let fy26 = year(&tax, "FY2026");
    assert_eq!(fy26["ird"], Value::Null);
    assert_eq!(
        fy26["provisional_tax"], 1_102_500,
        "from IRD's RIT for FY2025"
    );
    assert_eq!(
        payments(fy26)[3],
        ("Refund".into(), "2027-02-09".into(), -680_450)
    );

    let saved = put(
        json!({ "year_end": "2026-03-31", "provisional_tax": 1_063_700,
                            "residual_income_tax": 600_012, "other_charges": -12_000 }),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    assert_eq!(
        payments(year(&tax, "FY2026")),
        [
            ("Instalment 1 of 3".into(), "2025-08-28".into(), 354_500),
            ("Instalment 2 of 3".into(), "2026-01-15".into(), 354_600),
            ("Instalment 3 of 3".into(), "2026-05-07".into(), 354_600),
            ("Refund".into(), "2027-02-09".into(), -475_688),
        ]
    );
    assert_eq!(year(&tax, "FY2027")["provisional_tax"], 630_000);
    assert_eq!(payments(year(&tax, "FY2027"))[0].2, 210_000);
    // FY2025's $6,000 and $4,545 and FY2026's $10,637 are past due (and FY2027's instalments as
    // their dates pass).
    for label in ["FY2025", "FY2026"] {
        for p in year(&tax, label)["payments"].as_array().expect("payments") {
            let owed = p["amount"].as_i64().unwrap_or_default() > 0;
            assert_eq!(
                p["status"],
                if owed { "overdue" } else { "refund_due" },
                "{p}"
            );
        }
    }
    assert!(
        tax["overdue"].as_i64().unwrap_or_default() >= 2_118_200,
        "{}",
        tax["overdue"]
    );
    assert_eq!(tax["refunds_due"], 475_688);

    // Paying all of it, and FY2027's $6,300, leaves nothing overdue.
    b.ok(
        "POST",
        "/cash-movements",
        json!({ "kind": "income_tax_payment", "movement_date": "2026-06-01", "amount": 2_748_200, "description": "Income tax" }),
    )
    .await;
    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    assert_eq!(tax["overdue"], 0);
    assert!(
        year(&tax, "FY2027")["payments"]
            .as_array()
            .expect("payments")[..3]
            .iter()
            .all(|p| p["status"] == "paid")
    );

    // Removing a year's figures brings Solo's estimates back; removing them again is not found.
    let path = format!("{figures}?year_end=2026-03-31");
    let removed = b.app.delete(&path, &b.user.auth(), None).await;
    assert_eq!(removed.status, StatusCode::NO_CONTENT, "{}", removed.body);
    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    assert_eq!(year(&tax, "FY2026")["provisional_tax"], 1_102_500);
    assert_eq!(year(&tax, "FY2027")["provisional_tax"], Value::Null);
    let again = b.app.delete(&path, &b.user.auth(), None).await;
    assert_eq!(again.status, StatusCode::NOT_FOUND);

    // Another owner can neither change nor remove this business's figures, nor see them.
    let stranger = b.app.register("income-tax-ird-stranger").await;
    let other = b
        .app
        .put(
            &figures,
            &stranger.auth(),
            json!({ "year_end": "2025-03-31", "provisional_tax": 0 }),
        )
        .await;
    assert_eq!(other.status, StatusCode::NOT_FOUND);
    let other = b
        .app
        .delete(
            &format!("{figures}?year_end=2025-03-31"),
            &stranger.auth(),
            None,
        )
        .await;
    assert_eq!(other.status, StatusCode::NOT_FOUND);
    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    assert_eq!(year(&tax, "FY2025")["ird"]["provisional_tax"], 600_000);

    // The stranger's own business doesn't see them either.
    let theirs = b
        .app
        .post(
            "/api/v1/businesses",
            &stranger.auth(),
            json!({ "name": "Stranger Ltd", "reporting_basis": "accrual", "complete_onboarding": true }),
        )
        .await;
    let theirs = format!(
        "/api/v1/businesses/{}",
        theirs.body["id"].as_str().expect("id")
    );
    let saved = b
        .app
        .put(
            &format!("{theirs}/income-tax/ird-figures"),
            &stranger.auth(),
            json!({ "year_end": "2025-03-31", "provisional_tax": 100 }),
        )
        .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    assert_eq!(year(&tax, "FY2025")["ird"]["provisional_tax"], 600_000);
}

#[tokio::test]
async fn another_business_cannot_see_the_income_tax() {
    let b = Books::new("income-tax-private").await;
    let stranger = b.app.register("income-tax-stranger").await;
    let response = b
        .app
        .get(&format!("{}/income-tax", b.base), &stranger.auth())
        .await;
    assert_eq!(response.status, StatusCode::NOT_FOUND);
}

/// ACC levies on the same records, at each levy year's rates (per $100, excl. GST) plus 15% GST:
///
/// - FY2025 ($90,000, 2024/25: earners' levy $1.39, Working Safer $0.08): 1,251 + 72 = $1,323, GST
///   $198.45, $1,521.45 (no work levy until the owner enters their rate).
/// - FY2026 ($60,000, 2025/26: $1.45): 870 + 48 = $918, GST $137.70; with a $0.69 work levy,
///   870 + 414 + 48 = $1,332, GST $199.80, $1,531.80.
/// - FY2027 (nothing recorded, 2026/27: $1.52): nothing part-time; full-time it's levied on the
///   $50,501 minimum: 767.62 + 348.46 + 40.40 = $1,156.48, GST $173.47, $1,329.95.
#[tokio::test]
async fn acc_levies_by_year_with_the_owners_work_levy() {
    let b = Books::new("income-tax-acc").await;
    let customer = b
        .ok("POST", "/customers", json!({ "name": "Agency" }))
        .await;
    let categories = b.ok("GET", "/expense-categories", json!(null)).await;
    b.paid_invoice(&customer, "2024-06-20", 100_000, 10_000)
        .await;
    b.expense(&categories[0], "2024-07-01", 10_000).await;
    b.paid_invoice(&customer, "2025-05-20", 60_000, 6_000).await;

    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    assert_eq!(
        tax["acc_settings"],
        json!({ "work_levy_rate": null, "full_time": false })
    );
    let acc = &year(&tax, "FY2025")["acc"];
    assert_eq!(acc["liable_earnings"], 9_000_000);
    assert_eq!(acc["adjustment"], "none");
    assert_eq!(acc["earners_levy_rate"], "1.39");
    assert_eq!(acc["earners_levy"], 125_100);
    assert_eq!(acc["work_levy"], Value::Null);
    assert_eq!(acc["working_safer_levy"], 7_200);
    assert_eq!(acc["gst"], 19_845);
    assert_eq!(acc["total"], 152_145);
    assert_eq!(year(&tax, "FY2026")["acc"]["total"], 105_570);
    assert_eq!(year(&tax, "FY2027")["acc"]["total"], 0);

    let invalid = b
        .app
        .put(
            &format!("{}/income-tax/acc", b.base),
            &b.user.auth(),
            json!({ "work_levy_rate": "150", "full_time": true }),
        )
        .await;
    assert_eq!(invalid.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(invalid.field_error("work_levy_rate").is_some());

    let saved = b
        .app
        .put(
            &format!("{}/income-tax/acc", b.base),
            &b.user.auth(),
            json!({ "work_levy_rate": "0.69", "full_time": true }),
        )
        .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(
        saved.body,
        json!({ "work_levy_rate": "0.69", "full_time": true })
    );

    let tax = b.ok("GET", "/income-tax", json!(null)).await;
    let fy26 = &year(&tax, "FY2026")["acc"];
    assert_eq!(fy26["work_levy_rate"], "0.69");
    assert_eq!(fy26["work_levy"], 41_400);
    assert_eq!(fy26["gst"], 19_980);
    assert_eq!(fy26["total"], 153_180);
    let fy27 = &year(&tax, "FY2027")["acc"];
    assert_eq!(fy27["adjustment"], "minimum");
    assert_eq!(fy27["liable_earnings"], 5_050_100);
    assert_eq!(fy27["total"], 132_995);

    // Another owner can't change this business's settings.
    let stranger = b.app.register("income-tax-acc-stranger").await;
    let other = b
        .app
        .put(
            &format!("{}/income-tax/acc", b.base),
            &stranger.auth(),
            json!({ "work_levy_rate": null, "full_time": false }),
        )
        .await;
    assert_eq!(other.status, StatusCode::NOT_FOUND);
}
