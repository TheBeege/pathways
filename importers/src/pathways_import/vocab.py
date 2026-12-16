"""Vocabulary shared by the importers."""

# Cofactors, ions and other "currency" molecules (lower-case names) that say nothing about
# which reaction or route a molecule list is about. Modules add their own extras on top.
CURRENCY = frozenset({
    "h2o", "h+", "atp", "adp", "amp", "nad+", "nadh", "nadp+", "nadph", "fad", "fadh2", "coa",
    "co2", "o2", "pi", "ppi", "gtp", "gdp", "gmp", "utp", "udp", "ump", "ctp", "cdp", "cmp",
    "nh3", "hco3-", "h2o2", "na+", "k+", "cl-", "fe2+", "fe3+", "acetyl-coa",
})  # fmt: skip
