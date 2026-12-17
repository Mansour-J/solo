//! IRD's own figures for an income year (one row per business and year): the provisional tax IRD set,
//! the residual income tax as assessed, and penalties, interest and transfers.

use chrono::{DateTime, NaiveDate, Utc};
use serde::Serialize;
use sqlx::PgConnection;
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema, sqlx::FromRow)]
pub struct IrdFigures {
    pub year_end: NaiveDate,
    /// Provisional tax IRD set for the year (minor units); `null`: Solo's standard-option estimate.
    pub provisional_tax: Option<i64>,
    /// Residual income tax as IRD assessed it (minor units); `null`: Solo's estimate.
    pub residual_income_tax: Option<i64>,
    /// Penalties and interest, less credits transferred in, plus credits transferred out (net).
    pub other_charges: i64,
    pub notes: String,
    pub updated_at: DateTime<Utc>,
}

macro_rules! columns {
    () => {
        "year_end, provisional_tax, residual_income_tax, other_charges, notes, updated_at"
    };
}

pub async fn list(conn: &mut PgConnection) -> Result<Vec<IrdFigures>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT ",
        columns!(),
        " FROM income_tax_ird_figures ORDER BY year_end"
    ))
    .fetch_all(conn)
    .await
}

pub async fn find(
    conn: &mut PgConnection,
    year_end: NaiveDate,
) -> Result<Option<IrdFigures>, sqlx::Error> {
    sqlx::query_as(concat!(
        "SELECT ",
        columns!(),
        " FROM income_tax_ird_figures WHERE year_end = $1"
    ))
    .bind(year_end)
    .fetch_optional(conn)
    .await
}

pub struct FigureFields {
    pub year_end: NaiveDate,
    pub provisional_tax: Option<i64>,
    pub residual_income_tax: Option<i64>,
    pub other_charges: i64,
    pub notes: String,
}

pub async fn save(
    conn: &mut PgConnection,
    business_id: Uuid,
    user_id: Uuid,
    f: &FigureFields,
) -> Result<IrdFigures, sqlx::Error> {
    sqlx::query_as(concat!(
        "INSERT INTO income_tax_ird_figures
           (business_id, year_end, provisional_tax, residual_income_tax, other_charges, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (business_id, year_end) DO UPDATE SET provisional_tax = EXCLUDED.provisional_tax,
           residual_income_tax = EXCLUDED.residual_income_tax,
           other_charges = EXCLUDED.other_charges, notes = EXCLUDED.notes
         RETURNING ",
        columns!()
    ))
    .bind(business_id)
    .bind(f.year_end)
    .bind(f.provisional_tax)
    .bind(f.residual_income_tax)
    .bind(f.other_charges)
    .bind(&f.notes)
    .bind(user_id)
    .fetch_one(conn)
    .await
}

pub async fn delete(
    conn: &mut PgConnection,
    year_end: NaiveDate,
) -> Result<Option<Uuid>, sqlx::Error> {
    sqlx::query_scalar("DELETE FROM income_tax_ird_figures WHERE year_end = $1 RETURNING id")
        .bind(year_end)
        .fetch_optional(conn)
        .await
}
