"""Derived cause attributes for every exported product. No rule or threshold lives here.

The task names three classes: logging / fire / natural degradation. `presumed_cause` keeps those three values;
"logging" there means removal of tree cover by people for any purpose. `cause_group` splits it by `cause_detail`:
patches whose evidence matches the construction footprint (built-up or bare-soil rise near a road) become
"construction", the rest "other_human_clearing". `cause_label` is the plain-English text shown to users.
"""

CAUSE_LABELS = {
    "construction": "Clearing for construction (presumed)",
    "other_human_clearing": "Tree removal by people, purpose unknown (presumed)",
    "fire": "Fire (presumed)",
    "natural_degradation": "Natural degradation (presumed)",
}
CAUSE_GROUP_CODES = {"construction": 1, "other_human_clearing": 2, "fire": 3, "natural_degradation": 4}


def cause_group(props):
    """cause_group from presumed_cause and cause_detail."""
    cause = props.get("presumed_cause")
    if cause == "logging":
        return "construction" if props.get("cause_detail") == "construction" else "other_human_clearing"
    if cause in ("fire", "natural_degradation"):
        return cause
    raise ValueError(f"unknown presumed_cause: {cause!r}")


def add_cause_fields(props):
    """Set cause_group and cause_label on a patch property dict (in place) and return it."""
    group = cause_group(props)
    props["cause_group"] = group
    props["cause_label"] = CAUSE_LABELS[group]
    return props
