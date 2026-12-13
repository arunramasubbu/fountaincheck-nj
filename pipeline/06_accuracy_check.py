"""Step 6: compare what we extracted with what each district told the state.

For every Somerset district/charter:
  * our count of first-draw outlet samples (from the PDFs; blanks, flushed
    samples and retests left out)        vs  SOA "outlets tested"
  * our count of samples over 15 ppb     vs  SOA "outlets over 15 ppb"
Districts we couldn't extract are listed too, with the reason.
Output: data/accuracy_check.csv
"""
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent


def main():
    o = pd.read_csv(ROOT / "data" / "somerset_outlets.csv")
    a = pd.read_csv(ROOT / "data" / "audit.csv").dropna(subset=["entity_code"])
    a["soa_id"] = a.group + "-" + a.entity_code.astype(int).astype(str).str.zfill(4)
    som = a[a.county.str.contains("Somerset", case=False, na=False) & a.group.isin(["district", "charter"])]
    man = pd.read_csv(ROOT / "data" / "somerset_manifest.csv")

    fd = o[(o.sample_type == "first_draw") & (o["round"] == "2024-25")]
    ours = fd.groupby("soa_id").agg(our_outlets=("sample_id", "size"),
                                    our_over_15=("result_ppb", lambda s: int((s > 15).sum())),
                                    our_over_1=("result_ppb", lambda s: int((s > 1).sum())),
                                    our_nondetect=("nondetect", "sum"))
    rows = []
    for _, e in som.iterrows():
        r = dict(soa_id=e.soa_id, district=e["name"],
                 soa_outlets_tested=e.outlets_tested, soa_over_15=e.exceeded_count,
                 soa_answer=e.exceeded_answer)
        if e.soa_id in ours.index:
            q = ours.loc[e.soa_id]
            r.update(our_outlets=int(q.our_outlets), our_over_15=int(q.our_over_15),
                     our_over_1=int(q.our_over_1), our_nondetect=int(q.our_nondetect))
            diff = r["our_outlets"] - (e.outlets_tested if pd.notna(e.outlets_tested) else 0)
            r["outlet_difference"] = int(diff) if pd.notna(e.outlets_tested) else None
            same15 = pd.notna(e.exceeded_count) and r["our_over_15"] == int(e.exceeded_count)
            if same15 and diff == 0:
                r["result"] = "matches"
            elif same15:
                r["result"] = f"over-15 count matches; outlet count differs by {int(diff):+d}"
            else:
                r["result"] = "over-15 count does not match"
        else:
            why = man[man.soa_id == e.soa_id].note.dropna()
            r["result"] = "not extracted"
            r["note"] = why.iloc[0] if len(why) else ""
        rows.append(r)
    df = pd.DataFrame(rows)
    df.to_csv(ROOT / "data" / "accuracy_check.csv", index=False)
    pd.set_option("display.width", 220)
    print(df[["soa_id", "soa_outlets_tested", "our_outlets", "soa_over_15", "our_over_15", "result"]].to_string())


if __name__ == "__main__":
    main()
