from pathlib import Path

from pathways_import.human_gem import _Loader, parse, slugify

FIXTURE = Path(__file__).parent / "fixtures" / "human-gem"


def test_slugify():
    assert slugify("Glycolysis / Gluconeogenesis") == "glycolysis-gluconeogenesis"


def test_parse_fixture():
    model = parse(FIXTURE)

    assert model.version == "0.0.1-test"
    # Glucose appears in two compartments but is stored once.
    assert sorted(m["id"] for m in model.molecules) == ["MAM01965", "MAM01968"]
    assert model.molecules[0]["chebi_id"] == "CHEBI:4167"

    hexokinase = next(r for r in model.reactions if r["id"] == "MAR04394")
    assert hexokinase["reversible"] is False
    assert hexokinase["ec_codes"] == ["2.7.1.1"]
    assert hexokinase["rhea_id"] == "RHEA:17825"
    transport = next(r for r in model.reactions if r["id"] == "MAR09034")
    assert transport["reversible"] is True

    assert ("MAR04394", "MAM01965", "c", -1.0) in model.participants
    assert model.pathways["glycolysis-gluconeogenesis"]["kind"] == "metabolic"
    assert model.pathways["transport-reactions"]["kind"] == "transport"
    assert sorted(model.gene_claims) == [("MAR04394", "ENSG00000156515"), ("MAR04394", "ENSG00000159399")]
    assert model.references["MAR04394"] == ["123", "456"]


def test_yaml_no_stays_a_string():
    """Nitric oxide's name and formula are "NO", which YAML 1.1 reads as false."""
    import yaml

    doc = yaml.load("name: NO\nformula: NO\nflag: true\nother: false\nword: yes", Loader=_Loader)
    assert doc == {"name": "NO", "formula": "NO", "flag": True, "other": False, "word": "yes"}
