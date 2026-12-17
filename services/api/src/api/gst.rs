//! `/api/v1/businesses/{business_id}/gst` and `/income-tax`: GST returns, income tax and provisional
//! tax, and what is owed to IRD.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::context::BusinessContext;
use crate::error::AppResult;
use crate::repositories::ird_figures::IrdFigures;
use crate::services::gst_returns::{self, GstReturnBoxes, GstReturns};
use crate::services::income_tax::{self, AccSettings, IncomeTax, IrdFiguresInput};
use crate::state::AppState;

/// Every GST return period from the first GST record to today, with its IRD due date, the GST to pay
/// (or refund due), what has been paid and what is still owing.
#[utoipa::path(get, path = "/{business_id}/gst/returns", tag = "gst", params(("business_id" = uuid::Uuid, Path)),
    responses((status = OK, body = GstReturns)))]
async fn list_returns(
    State(state): State<AppState>,
    ctx: BusinessContext,
) -> AppResult<Json<GstReturns>> {
    Ok(Json(gst_returns::returns(&state, &ctx).await?))
}

#[derive(serde::Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct BoxesQuery {
    /// The last day of the return's period.
    pub end: chrono::NaiveDate,
}

/// The figures for IRD's GST return (boxes 5 to 15) for one period, ready to copy into myIR.
#[utoipa::path(get, path = "/{business_id}/gst/returns/boxes", tag = "gst", params(("business_id" = uuid::Uuid, Path), BoxesQuery),
    responses((status = OK, body = GstReturnBoxes), (status = NOT_FOUND, body = crate::error::ErrorBody)))]
async fn return_boxes(
    State(state): State<AppState>,
    ctx: BusinessContext,
    super::extract::ApiQuery(q): super::extract::ApiQuery<BoxesQuery>,
) -> AppResult<Json<GstReturnBoxes>> {
    Ok(Json(gst_returns::boxes(&state, &ctx, q.end).await?))
}

/// Income tax for each income year: taxable income, tax by IRD's bands, tax withheld, residual
/// income tax, provisional tax (standard option) and terminal tax, with what has been paid.
#[utoipa::path(get, path = "/{business_id}/income-tax", tag = "gst", params(("business_id" = uuid::Uuid, Path)),
    responses((status = OK, body = IncomeTax)))]
async fn get_income_tax(
    State(state): State<AppState>,
    ctx: BusinessContext,
) -> AppResult<Json<IncomeTax>> {
    Ok(Json(income_tax::summary(&state, &ctx).await?))
}

/// Saves the owner's ACC work levy rate (dollars per $100 for their classification unit) and whether
/// they work full-time, for the ACC levy estimate on the Income tax page.
#[utoipa::path(put, path = "/{business_id}/income-tax/acc", tag = "gst", params(("business_id" = uuid::Uuid, Path)),
    request_body = AccSettings,
    responses((status = OK, body = AccSettings), (status = UNPROCESSABLE_ENTITY, body = crate::error::ErrorBody)))]
async fn save_acc_settings(
    State(state): State<AppState>,
    ctx: BusinessContext,
    super::extract::ApiJson(input): super::extract::ApiJson<AccSettings>,
) -> AppResult<Json<AccSettings>> {
    Ok(Json(
        income_tax::save_acc_settings(&state, &ctx, input).await?,
    ))
}

/// Records IRD's own figures for an income year, from myIR: the provisional tax IRD set, the residual
/// income tax on its assessment, and its penalties, interest and transfers. The year's instalments,
/// terminal tax and refund then follow IRD's figures instead of Solo's estimates.
#[utoipa::path(put, path = "/{business_id}/income-tax/ird-figures", tag = "gst", params(("business_id" = uuid::Uuid, Path)),
    request_body = IrdFiguresInput,
    responses((status = OK, body = IrdFigures), (status = UNPROCESSABLE_ENTITY, body = crate::error::ErrorBody)))]
async fn save_ird_figures(
    State(state): State<AppState>,
    ctx: BusinessContext,
    super::extract::ApiJson(input): super::extract::ApiJson<IrdFiguresInput>,
) -> AppResult<Json<IrdFigures>> {
    Ok(Json(
        income_tax::save_ird_figures(&state, &ctx, input).await?,
    ))
}

#[derive(serde::Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct IncomeYearQuery {
    /// The last day of the income year.
    pub year_end: chrono::NaiveDate,
}

/// Removes IRD's figures for an income year, so Solo's estimates apply again.
#[utoipa::path(delete, path = "/{business_id}/income-tax/ird-figures", tag = "gst", params(("business_id" = uuid::Uuid, Path), IncomeYearQuery),
    responses((status = NO_CONTENT), (status = NOT_FOUND, body = crate::error::ErrorBody)))]
async fn delete_ird_figures(
    State(state): State<AppState>,
    ctx: BusinessContext,
    super::extract::ApiQuery(q): super::extract::ApiQuery<IncomeYearQuery>,
) -> AppResult<StatusCode> {
    income_tax::delete_ird_figures(&state, &ctx, q.year_end).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_returns))
        .routes(routes!(return_boxes))
        .routes(routes!(get_income_tax))
        .routes(routes!(save_acc_settings))
        .routes(routes!(save_ird_figures, delete_ird_figures))
}
