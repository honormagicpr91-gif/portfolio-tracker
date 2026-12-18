"""Parser for Excel (.xlsx) and CSV/TSV portfolio transaction files."""

from __future__ import annotations

import csv
import io
import re
import unicodedata
from datetime import date, datetime
from typing import Any

from openpyxl import load_workbook

HEADER_ALIASES: dict[str, set[str]] = {
    "date": {"fecha", "date", "dia", "fecha operacion", "fecha de operacion", "trade date"},
    "settle_date": {"settle date"},
    "type": {"tipo", "type", "operacion", "movimiento", "accion", "side", "activity type"},
    "symbol": {"ticker", "symbol", "simbolo", "activo", "emisora", "symbol / description"},
    "market": {"mercado", "market", "bolsa", "exchange"},
    "shares": {"cantidad", "shares", "titulos", "acciones", "qty", "quantity"},
    "price": {"precio", "price", "precio unitario", "monto", "importe", "amount", "valor", "usd"},
    "currency": {"moneda", "currency", "divisa"},
    "fx_rate": {"tipo de cambio", "tc", "fx", "fx_rate", "exchange rate", "tipo cambio"},
    "mxn_total": {"total mxn", "cantidad de pesos", "mxn", "pesos", "total pesos"},
    "fee": {"comision", "comisiones", "fee", "fees", "costo"},
    "notes": {"notas", "notes", "nota", "comentario", "comentarios", "descripcion"},
}

TYPE_MAP: dict[str, str] = {
    "compra": "BUY",
    "buy": "BUY",
    "c": "BUY",
    "venta": "SELL",
    "sell": "SELL",
    "v": "SELL",
    "dividendo": "DIVIDEND",
    "dividendos": "DIVIDEND",
    "dividend": "DIVIDEND",
    "div": "DIVIDEND",
    "deposito": "DEPOSIT",
    "deposit": "DEPOSIT",
    "aporte": "DEPOSIT",
    "aportacion": "DEPOSIT",
    "cdep": "DEPOSIT",
    "retiro": "WITHDRAWAL",
    "withdrawal": "WITHDRAWAL",
    "extraccion": "WITHDRAWAL",
    "csd": "WITHDRAWAL",
}


def _norm_text(value: Any) -> str:
    text = str(value or "").strip().lower()
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", text)


def _parse_date(value: Any) -> str:
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()

    raw = str(value or "").strip()
    if not raw:
        raise ValueError("Fecha vacía")

    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d/%m/%y", "%d-%m-%Y", "%Y/%m/%d", "%m/%d/%Y", "%m/%d/%y"):
        try:
            return datetime.strptime(raw, fmt).date().isoformat()
        except ValueError:
            continue

    raise ValueError(f"Formato de fecha no reconocido: {raw}")


def _parse_number(value: Any, default: float | None = None) -> float:
    if value is None or str(value).strip() == "":
        if default is not None:
            return default
        raise ValueError("Valor numérico vacío")
    if isinstance(value, (int, float)):
        return float(value)

    raw_str = str(value).strip()
    is_neg = (raw_str.startswith("(") and raw_str.endswith(")")) or raw_str.startswith("-")
    cleaned = re.sub(r"[^\d,.]", "", raw_str)
    if not cleaned:
        if default is not None:
            return default
        raise ValueError(f"Número inválido: {value}")

    # Handle European decimal comma vs US thousands comma
    if "," in cleaned and "." in cleaned:
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        # e.g. "12,50" -> "12.50"
        cleaned = cleaned.replace(",", ".")

    val = float(cleaned)
    return -val if is_neg and val > 0 else val


def _decode_text(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _read_csv_rows(text: str) -> list[list[Any]]:
    sample = "\n".join(text.splitlines()[:10])
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
        delimiter = dialect.delimiter
    except csv.Error:
        delimiter = ";" if sample.count(";") > sample.count(",") else ","
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    return [row for row in reader if any(str(cell).strip() for cell in row)]


def _read_xlsx_rows(raw_bytes: bytes) -> list[list[Any]]:
    wb = load_workbook(filename=io.BytesIO(raw_bytes), data_only=True, read_only=True)
    try:
        ws = wb.active
        rows: list[list[Any]] = []
        for row in ws.iter_rows(values_only=True):
            if any(cell is not None and str(cell).strip() != "" for cell in row):
                rows.append(list(row))
        return rows
    finally:
        wb.close()


def parse_transactions_data(
    content: bytes | str,
    filename: str = "import.csv",
) -> dict[str, Any]:
    """Parse an Excel (.xlsx) or CSV/TSV file or raw text into validated transaction dicts."""
    lower_name = filename.lower().strip()
    if isinstance(content, bytes):
        if lower_name.endswith((".xlsx", ".xlsm")):
            raw_rows = _read_xlsx_rows(content)
        else:
            raw_rows = _read_csv_rows(_decode_text(content))
    else:
        raw_rows = _read_csv_rows(content)

    if not raw_rows:
        return {
            "rows": [],
            "errors": [{"row": 0, "message": "El archivo está vacío."}],
            "total_rows": 0,
            "valid_count": 0,
            "error_count": 1,
            "detected_columns": {},
        }

    # Scan first 25 rows to locate the real table header (skips top summary blocks like Fondeo MXN-USD)
    header_idx = 0
    col_map: dict[str, int] = {}
    for r_idx, candidate in enumerate(raw_rows[:25]):
        cand_map: dict[str, int] = {}
        for idx, cell in enumerate(candidate):
            norm = _norm_text(cell)
            for canonical, aliases in HEADER_ALIASES.items():
                if norm in aliases and canonical not in cand_map:
                    cand_map[canonical] = idx
                    break
        if "date" in cand_map and "price" in cand_map and ("type" in cand_map or "symbol" in cand_map):
            header_idx = r_idx
            col_map = cand_map
            break

    missing_required = [k for k in ("date", "price") if k not in col_map]
    if "type" not in col_map and "symbol" not in col_map:
        missing_required.append("type")
    if missing_required:
        return {
            "rows": [],
            "errors": [
                {
                    "row": 1,
                    "message": (
                        "No se reconocieron las columnas obligatorias "
                        f"({', '.join(missing_required)}). "
                        "Asegúrate de incluir encabezados como: Fecha, Tipo, Ticker/USD, Cantidad/Tipo de cambio, Precio."
                    ),
                }
            ],
            "total_rows": max(0, len(raw_rows) - 1),
            "valid_count": 0,
            "error_count": 1,
            "cash_only": False,
            "detected_columns": col_map,
        }

    parsed_rows: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    data_rows = raw_rows[header_idx + 1 :]

    def get_cell(row: list[Any], key: str) -> Any:
        idx = col_map.get(key)
        if idx is None or idx >= len(row):
            return None
        return row[idx]

    for row_num, row in enumerate(data_rows, start=header_idx + 2):
        try:
            raw_date = get_cell(row, "date")
            raw_price = get_cell(row, "price")
            # Skip trailing empty template rows (e.g. blank date & blank amount)
            if (raw_date is None or str(raw_date).strip() == "") and (
                raw_price is None or str(raw_price).strip() == ""
            ):
                continue

            # For GBM/IBKR mixed sheets where Settle Date is consistent MM/DD/YYYY when Trade Date is ambiguous
            iso_date = _parse_date(raw_date)
            raw_type_cell = get_cell(row, "type")
            raw_type = _norm_text(raw_type_cell)
            raw_sym_cell = get_cell(row, "symbol")
            raw_sym_norm = _norm_text(raw_sym_cell)

            tx_type = TYPE_MAP.get(raw_type)
            if not tx_type and raw_sym_norm in TYPE_MAP:
                tx_type = TYPE_MAP[raw_sym_norm]
            if not tx_type:
                raise ValueError(f"Tipo desconocido: '{raw_type_cell}'")

            # Skip rows with empty amount on pre-filled template rows
            if raw_price is None or str(raw_price).strip() == "":
                continue

            raw_symbol = str(raw_sym_cell or "").upper().strip()
            if tx_type in {"DEPOSIT", "WITHDRAWAL"}:
                symbol = "CASH"
            else:
                if not raw_symbol:
                    raise ValueError("Falta el Ticker del activo")
                symbol = raw_symbol

            if tx_type in {"BUY", "SELL"}:
                shares = _parse_number(get_cell(row, "shares"))
                if shares <= 0:
                    raise ValueError("La cantidad debe ser mayor que 0")
            else:
                shares = _parse_number(get_cell(row, "shares"), default=0.0)

            price = _parse_number(raw_price)
            if tx_type in {"DEPOSIT", "WITHDRAWAL"}:
                if price < 0:
                    tx_type = "WITHDRAWAL"
                price = abs(price)
            if price <= 0:
                raise ValueError("El precio/monto debe ser mayor que 0")

            fx_rate_val: float | None = None
            if tx_type in {"DEPOSIT", "WITHDRAWAL"}:
                raw_fx = get_cell(row, "fx_rate")
                if raw_fx is not None and str(raw_fx).strip() != "":
                    parsed_fx = _parse_number(raw_fx, default=0.0)
                    if parsed_fx > 0:
                        fx_rate_val = round(parsed_fx, 6)
                if fx_rate_val is None:
                    raw_mxn = get_cell(row, "mxn_total")
                    if raw_mxn is not None and str(raw_mxn).strip() != "":
                        parsed_mxn = abs(_parse_number(raw_mxn, default=0.0))
                        if parsed_mxn > 0 and price > 0:
                            fx_rate_val = round(parsed_mxn / price, 6)

            fee = _parse_number(get_cell(row, "fee"), default=0.0)
            currency = str(get_cell(row, "currency") or "USD").upper().strip() or "USD"
            notes = str(get_cell(row, "notes") or "").strip()
            if not notes and tx_type in {"DEPOSIT", "WITHDRAWAL"} and raw_symbol and raw_symbol != "CASH":
                notes = str(raw_sym_cell).strip()
            market = str(get_cell(row, "market") or "").strip()
            if market and not notes:
                notes = f"Mercado: {market}"

            parsed_rows.append(
                {
                    "date": iso_date,
                    "type": tx_type,
                    "symbol": symbol,
                    "shares": round(shares, 8),
                    "price": round(price, 8),
                    "fee": round(max(0.0, fee), 8),
                    "currency": currency,
                    "fx_rate": fx_rate_val,
                    "notes": notes,
                }
            )
        except Exception as exc:
            errors.append({"row": row_num, "message": str(exc)})

    cash_only = bool(parsed_rows) and all(r["type"] in {"DEPOSIT", "WITHDRAWAL"} for r in parsed_rows)
    return {
        "rows": parsed_rows,
        "errors": errors,
        "total_rows": len(data_rows),
        "valid_count": len(parsed_rows),
        "error_count": len(errors),
        "cash_only": cash_only,
        "detected_columns": col_map,
    }
