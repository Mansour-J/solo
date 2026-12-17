//! Key dates: GST returns, provisional and terminal tax, the income tax return (IR3) and the end of
//! the financial year. `upcoming` gives the dashboard the next few with the days left; `year` gives
//! Planning › Key dates every date in one financial year, passed and ahead. The dates and amounts
//! come from the GST and income tax services, so they match those pages exactly.

use chrono::{Datelike, Duration, NaiveDate};
use serde::Serialize;
use utoipa::ToSchema;

use crate::context::BusinessContext;
use crate::domain::business::{financial_year, financial_year_label};
use crate::domain::gst_returns::{GstPeriod, due_date as gst_due_date, periods_between};
use crate::domain::income_tax::{instalment_dates, split, standard_provisional};
use crate::domain::nz_calendar::next_working_day;
use crate::error::{AppError, AppResult};
use crate::services::businesses::business_today;
use crate::services::gst_returns::{self, GstReturnStatus};
use crate::services::income_tax::{self, TaxPaymentKind, TaxPaymentStatus};
use crate::services::invoices::load_business;
use crate::state::AppState;

/// Dates within this many days are "due soon".
const DUE_SOON_DAYS: i64 = 14;
/// How many dates the dashboard shows.
const MAX_DATES: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum KeyDateKind {
    GstReturn,
    ProvisionalTax,
    TerminalTax,
    IncomeTaxReturn,
    YearEnd,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum KeyDateUrgency {
    /// Past the date with something still to do or pay.
    Overdue,
    /// Within two weeks.
    DueSoon,
    Upcoming,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct KeyDate {
    pub kind: KeyDateKind,
    /// "GST return", "Provisional tax".
    pub title: String,
    /// What it's for, e.g. "1 Oct – 30 Nov 2026" or "Instalment 2 of 3, FY2027".
    pub detail: String,
    pub date: NaiveDate,
    /// Days from today (negative when overdue).
    pub days_left: i64,
    /// Amount to pay so far (minor units), when there is one.
    pub amount: Option<i64>,
    pub urgency: KeyDateUrgency,
    /// The client route that deals with it.
    pub link: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct KeyDates {
    pub today: NaiveDate,
    /// Overdue first, then by date; at most six.
    pub items: Vec<KeyDate>,
}

fn short(date: NaiveDate) -> String {
    date.format("%-d %b %Y").to_string()
}

/// A GST period: "1 Feb – 31 Mar 2026", or "1 Dec 2025 – 31 Jan 2026" across a new year.
fn period(start: NaiveDate, end: NaiveDate) -> String {
    if start.year() == end.year() {
        format!("{} – {}", start.format("%-d %b"), short(end))
    } else {
        format!("{} – {}", short(start), short(end))
    }
}

/// The income tax return (IR3) for the year ending on `year_end`, without a tax agent: 7 July.
fn ir3_due(year_end: NaiveDate) -> Option<NaiveDate> {
    NaiveDate::from_ymd_opt(year_end.year() + i32::from(year_end.month() > 6), 7, 7)
        .map(next_working_day)
}

fn item(
    today: NaiveDate,
    kind: KeyDateKind,
    title: &str,
    detail: String,
    (date, overdue): (NaiveDate, bool),
    amount: Option<i64>,
    link: &str,
) -> KeyDate {
    let days_left = (date - today).num_days();
    KeyDate {
        kind,
        title: title.into(),
        detail,
        date,
        days_left,
        amount,
        urgency: if overdue {
            KeyDateUrgency::Overdue
        } else if days_left <= DUE_SOON_DAYS {
            KeyDateUrgency::DueSoon
        } else {
            KeyDateUrgency::Upcoming
        },
        link: link.into(),
    }
}

pub async fn upcoming(state: &AppState, ctx: &BusinessContext) -> AppResult<KeyDates> {
    let mut tx = state
        .db
        .begin_business(ctx.user_id(), ctx.business_id)
        .await?;
    let business = load_business(&mut tx, ctx.business_id).await?;
    tx.commit().await?;
    let today = business_today(&business.timezone);
    let mut items = Vec::new();

    // GST: returns still to pay or file, including the one in progress.
    let gst = gst_returns::returns(state, ctx).await?;
    if gst.gst_registered {
        for r in &gst.returns {
            let open = match r.status {
                GstReturnStatus::Overdue => true,
                GstReturnStatus::ToFile | GstReturnStatus::InProgress => r.due_date >= today,
                _ => false,
            };
            if open {
                items.push(item(
                    today,
                    KeyDateKind::GstReturn,
                    "GST return",
                    period(r.start, r.end),
                    (r.due_date, r.status == GstReturnStatus::Overdue),
                    (r.outstanding > 0).then_some(r.outstanding),
                    "/gst",
                ));
            }
        }
    }

    // Income tax: provisional instalments and terminal tax still to pay.
    let tax = income_tax::summary(state, ctx).await?;
    for year in &tax.years {
        for p in &year.payments {
            let overdue = p.status == TaxPaymentStatus::Overdue;
            let open = overdue
                || (matches!(
                    p.status,
                    TaxPaymentStatus::Upcoming | TaxPaymentStatus::InProgress
                ) && p.due_date >= today);
            if !open {
                continue;
            }
            let (kind, title) = match p.kind {
                TaxPaymentKind::Provisional => (KeyDateKind::ProvisionalTax, "Provisional tax"),
                TaxPaymentKind::Terminal => (KeyDateKind::TerminalTax, "Terminal tax"),
            };
            items.push(item(
                today,
                kind,
                title,
                format!("{}, {}", p.label, year.label),
                (p.due_date, overdue),
                (p.outstanding > 0).then_some(p.outstanding),
                "/income-tax",
            ));
        }
    }

    // The income tax return (IR3) for the last year that ended: due 7 July.
    let (month, day) = (
        business.financial_year_start_month as u32,
        business.financial_year_start_day as u32,
    );
    let (year_start, year_end) = financial_year(today, month, day);
    let last_end = year_start - Duration::days(1);
    if let Some(due) = ir3_due(last_end).filter(|due| *due >= today) {
        let label = tax
            .years
            .iter()
            .find(|y| y.end == last_end)
            .map(|y| y.label.clone())
            .unwrap_or_else(|| format!("year to {}", short(last_end)));
        items.push(item(
            today,
            KeyDateKind::IncomeTaxReturn,
            "Income tax return (IR3)",
            format!("For {label}, without a tax agent"),
            (due, false),
            None,
            "/income-tax",
        ));
    }

    // The end of this financial year: depreciation, home office and asset reviews follow it.
    items.push(item(
        today,
        KeyDateKind::YearEnd,
        "Financial year ends",
        "Then make your yearly report".into(),
        (year_end, false),
        None,
        "/year-end",
    ));

    items.sort_by_key(|i| (i.urgency != KeyDateUrgency::Overdue, i.date));
    items.truncate(MAX_DATES);
    Ok(KeyDates { today, items })
}

// ─── Every key date in a financial year (Planning › Key dates) ───────────────

/// Where a date in the year stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum KeyDateStatus {
    /// Past its date with something still to pay.
    Overdue,
    /// Today or within two weeks.
    DueSoon,
    /// More than two weeks away.
    Upcoming,
    /// Paid in full.
    Paid,
    /// IRD owes a refund that hasn't been recorded as received.
    RefundDue,
    /// The refund was received.
    Refunded,
    /// Past, with nothing recorded to pay: a nil GST return, the IR3 return or the end of the year.
    Passed,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct YearKeyDate {
    pub kind: KeyDateKind,
    /// "GST return", "Provisional tax".
    pub title: String,
    /// What it's for, e.g. "1 Oct – 30 Nov 2026" or "Instalment 2 of 3, FY2027".
    pub detail: String,
    pub date: NaiveDate,
    /// Days from today: negative once the date has passed.
    pub days_left: i64,
    /// The return's or payment's amount (minor units): positive to pay, negative a refund. Absent
    /// when there is nothing to pay or it isn't known yet.
    pub amount: Option<i64>,
    /// Of `amount`, what is still to pay or receive.
    pub outstanding: i64,
    /// The amount can still change: a GST period or income year in progress, or next year's
    /// provisional tax worked out from this year's estimate.
    pub estimate: bool,
    pub status: KeyDateStatus,
    /// The client route that deals with it.
    pub link: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct KeyDatesYear {
    pub today: NaiveDate,
    /// "FY2027".
    pub label: String,
    pub start: NaiveDate,
    pub end: NaiveDate,
    /// The first day of the earliest year that can be shown: the books' first financial year.
    pub earliest: NaiveDate,
    /// The last day of the latest year that can be shown: next financial year.
    pub latest: NaiveDate,
    /// Every date in the year, in date order.
    pub items: Vec<YearKeyDate>,
}

/// A date with nothing paid or owing on it: passed, due soon or upcoming.
fn by_date(date: NaiveDate, today: NaiveDate) -> KeyDateStatus {
    let days = (date - today).num_days();
    if days < 0 {
        KeyDateStatus::Passed
    } else if days <= DUE_SOON_DAYS {
        KeyDateStatus::DueSoon
    } else {
        KeyDateStatus::Upcoming
    }
}

/// Every key date in the financial year containing `date` (today's year by default), from the books'
/// first year to next year.
pub async fn year(
    state: &AppState,
    ctx: &BusinessContext,
    date: Option<NaiveDate>,
) -> AppResult<KeyDatesYear> {
    let mut tx = state
        .db
        .begin_business(ctx.user_id(), ctx.business_id)
        .await?;
    let business = load_business(&mut tx, ctx.business_id).await?;
    tx.commit().await?;
    let today = business_today(&business.timezone);
    let (month, day) = (
        business.financial_year_start_month as u32,
        business.financial_year_start_day as u32,
    );
    let (start, end) = financial_year(date.unwrap_or(today), month, day);
    let (current_start, current_end) = financial_year(today, month, day);
    let gst = gst_returns::returns(state, ctx).await?;
    let tax = income_tax::summary(state, ctx).await?;

    // Years are newest first: the oldest is the books' first year.
    let earliest = tax
        .years
        .last()
        .map_or(current_start, |y| y.start)
        .min(current_start);
    let latest = financial_year(current_end + Duration::days(1), month, day).1;
    if start < earliest || end > latest {
        return Err(AppError::validation(
            "date",
            &format!(
                "Choose a year from {} to {}.",
                financial_year_label(financial_year(earliest, month, day).1),
                financial_year_label(latest)
            ),
        ));
    }

    let in_year = |d: NaiveDate| d >= start && d <= end;
    let entry = |kind, title: &str, detail: String, date: NaiveDate, link: &str| YearKeyDate {
        kind,
        title: title.into(),
        detail,
        date,
        days_left: (date - today).num_days(),
        amount: None,
        outstanding: 0,
        estimate: false,
        status: by_date(date, today),
        link: link.into(),
    };
    let mut items = Vec::new();

    // GST returns due this year, from the GST page where the books have them, else by IRD's rules
    // (periods that haven't started, or came before the books).
    if gst.gst_registered {
        let end_month = business.gst_period_end_month as u32;
        let periods = periods_between(
            start - Duration::days(200),
            end,
            business.gst_period,
            end_month,
        );
        for p in periods {
            let due = gst_due_date(p.end);
            if !in_year(due) || business.gst_registered_from.is_some_and(|r| p.end < r) {
                continue;
            }
            let mut item = entry(
                KeyDateKind::GstReturn,
                "GST return",
                period(p.start, p.end),
                due,
                "/gst",
            );
            if let Some(r) = gst.returns.iter().find(|r| r.end == p.end) {
                item.amount = (r.net != 0).then_some(r.net);
                item.outstanding = r.outstanding;
                item.estimate = r.status == GstReturnStatus::InProgress;
                item.status = match r.status {
                    GstReturnStatus::Overdue => KeyDateStatus::Overdue,
                    GstReturnStatus::Paid => KeyDateStatus::Paid,
                    GstReturnStatus::RefundDue => KeyDateStatus::RefundDue,
                    GstReturnStatus::Refunded => KeyDateStatus::Refunded,
                    GstReturnStatus::InProgress
                    | GstReturnStatus::ToFile
                    | GstReturnStatus::Nil => item.status,
                };
            }
            items.push(item);
        }
    }

    // Provisional and terminal tax due this year, from the income tax page.
    for year in &tax.years {
        for p in year.payments.iter().filter(|p| in_year(p.due_date)) {
            let (kind, title) = match p.kind {
                TaxPaymentKind::Provisional => (KeyDateKind::ProvisionalTax, "Provisional tax"),
                TaxPaymentKind::Terminal => (KeyDateKind::TerminalTax, "Terminal tax"),
            };
            let mut item = entry(
                kind,
                title,
                format!("{}, {}", p.label, year.label),
                p.due_date,
                "/income-tax",
            );
            if p.amount != 0 {
                item.amount = Some(p.amount);
                item.outstanding = p.outstanding;
                item.estimate = p.status == TaxPaymentStatus::InProgress;
                item.status = match p.status {
                    TaxPaymentStatus::Overdue => KeyDateStatus::Overdue,
                    TaxPaymentStatus::Paid => KeyDateStatus::Paid,
                    TaxPaymentStatus::RefundDue => KeyDateStatus::RefundDue,
                    TaxPaymentStatus::Refunded => KeyDateStatus::Refunded,
                    TaxPaymentStatus::Upcoming | TaxPaymentStatus::InProgress => item.status,
                };
            }
            items.push(item);
        }
    }

    // Next year's provisional tax isn't in the books yet: the standard option, this year's
    // residual income tax (IRD's, once entered, else the estimate so far) plus 5%.
    if let Some(current) = tax.years.first().filter(|y| y.end == current_end) {
        let rit = current
            .ird
            .as_ref()
            .and_then(|f| f.residual_income_tax)
            .unwrap_or(current.residual_income_tax);
        if let Some(total) = standard_provisional(rit) {
            let next_start = current_end + Duration::days(1);
            let six_monthly =
                business.gst_registered && business.gst_period == GstPeriod::SixMonthly;
            let dates = instalment_dates(next_start, six_monthly);
            let count = dates.len();
            for (n, (due, amount)) in dates.into_iter().zip(split(total, count)).enumerate() {
                if !in_year(due) {
                    continue;
                }
                let mut item = entry(
                    KeyDateKind::ProvisionalTax,
                    "Provisional tax",
                    format!(
                        "Instalment {} of {count}, {}",
                        n + 1,
                        financial_year_label(latest)
                    ),
                    due,
                    "/income-tax",
                );
                item.amount = Some(amount);
                item.outstanding = amount;
                item.estimate = true;
                items.push(item);
            }
        }
    }

    // The income tax return (IR3) for the year before, or for this one with a late balance date.
    for year_end in [start - Duration::days(1), end] {
        if let Some(due) = ir3_due(year_end).filter(|due| in_year(*due)) {
            items.push(entry(
                KeyDateKind::IncomeTaxReturn,
                "Income tax return (IR3)",
                format!(
                    "For {}, without a tax agent",
                    financial_year_label(year_end)
                ),
                due,
                "/income-tax",
            ));
        }
    }

    items.push(entry(
        KeyDateKind::YearEnd,
        "Financial year ends",
        "Then make your yearly report".into(),
        end,
        "/year-end",
    ));

    items.sort_by_key(|i| i.date);
    Ok(KeyDatesYear {
        today,
        label: financial_year_label(end),
        start,
        end,
        earliest,
        latest,
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).expect("date")
    }

    #[test]
    fn a_date_is_passed_due_soon_or_upcoming() {
        let today = d(2026, 12, 18);
        assert_eq!(by_date(d(2026, 12, 17), today), KeyDateStatus::Passed);
        assert_eq!(by_date(today, today), KeyDateStatus::DueSoon);
        assert_eq!(by_date(d(2027, 1, 1), today), KeyDateStatus::DueSoon);
        assert_eq!(by_date(d(2027, 1, 2), today), KeyDateStatus::Upcoming);
    }

    #[test]
    fn a_gst_period_names_both_years_across_a_new_year() {
        assert_eq!(period(d(2026, 2, 1), d(2026, 3, 31)), "1 Feb – 31 Mar 2026");
        assert_eq!(
            period(d(2025, 12, 1), d(2026, 1, 31)),
            "1 Dec 2025 – 31 Jan 2026"
        );
    }

    #[test]
    fn the_ir3_is_due_on_7_july_or_the_next_working_day() {
        assert_eq!(ir3_due(d(2026, 3, 31)), Some(d(2026, 7, 7)));
        // 7 July 2029 is a Saturday.
        assert_eq!(ir3_due(d(2029, 3, 31)), Some(d(2029, 7, 9)));
    }
}
