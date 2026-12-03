"""Reference lists: indicators, provinces, months. One place to change them."""

PROVINCES = [
    "Central",
    "Copperbelt",
    "Eastern",
    "Luapula",
    "Lusaka",
    "Muchinga",
    "Northern",
    "North-Western",
    "Southern",
    "Western",
]

NATIONAL = "Zambia"

# code -> (name, unit, plausible min, plausible max)
INDICATORS = {
    "cpi_annual": ("Annual inflation (CPI)", "percent", -5.0, 60.0),
    "cpi_monthly": ("Monthly inflation (CPI)", "percent", -5.0, 15.0),
    "cpi_food_annual": ("Annual food inflation", "percent", -10.0, 70.0),
    "cpi_nonfood_annual": ("Annual non-food inflation", "percent", -10.0, 70.0),
    "exports": ("Total exports", "K billion", 0.0, 200.0),
    "imports": ("Total imports", "K billion", 0.0, 200.0),
    "trade_balance": ("Trade balance (surplus +, deficit -)", "K billion", -100.0, 100.0),
}

MONTHS = {
    m: i
    for i, m in enumerate(
        [
            "january", "february", "march", "april", "may", "june",
            "july", "august", "september", "october", "november", "december",
        ],
        start=1,
    )
}
MONTHS.update({k[:3]: v for k, v in list(MONTHS.items())})
MONTHS["sept"] = 9


def normalise_province(text: str) -> str | None:
    """Map 'north western', 'NorthWestern', 'Copperbelt Province' -> canonical name."""
    key = text.lower().replace("province", "").replace("-", "").replace(" ", "").strip()
    for p in PROVINCES:
        if p.lower().replace("-", "") == key:
            return p
    return None


def period_str(year: int, month: int) -> str:
    return f"{year:04d}-{month:02d}"
