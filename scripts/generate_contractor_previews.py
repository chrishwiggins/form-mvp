#!/usr/bin/env python3
"""
Contractor Preview Generator

Generates fast-loading "top-N" contractor preview files from unlimited datasets.
These enable instant page load while unlimited data loads in background.

Usage:
    python3 scripts/generate_contractor_previews.py
    python3 scripts/generate_contractor_previews.py --top-n 20  # Custom preview size
    python3 scripts/generate_contractor_previews.py --agency gsa  # B6: one agency only

--agency (repeatable) writes only those agencies' previews and adds their rows
to preview_summary.json, leaving every other preview file and summary row as
it was. spending.html loads data/contractors_preview/<key>_contractors_preview.json
first; with no preview file the Top Contractors table stays on "Loading", so a
newly added agency needs one (batch B6 of [internal note, not in this copy]).
"""

import argparse
import json
import os
from datetime import datetime


def generate_preview_files(top_n=10, only=()):
    """Generate top-N preview files from unlimited contractor data."""

    if not os.path.exists("data/contractors"):
        print("No contractor data directory found. Run make refresh-spending first.")
        return

    contractor_files = []
    for filename in os.listdir("data/contractors"):
        if filename.endswith("_contractors_fy2024.json"):
            if only and filename.replace("_contractors_fy2024.json", "") not in only:
                continue
            contractor_files.append(filename)

    if not contractor_files:
        print("No contractor files found in data/contractors/")
        return

    print(f"Generating top-{top_n} previews for {len(contractor_files)} agencies...")

    # Create previews directory
    preview_dir = "data/contractors_preview"
    os.makedirs(preview_dir, exist_ok=True)

    summary = {
        "generated_at": datetime.now().isoformat(),
        "top_n": top_n,
        "agencies": {},
        "total_preview_size_kb": 0,
    }

    for filename in contractor_files:
        filepath = os.path.join("data/contractors", filename)
        agency_key = filename.replace("_contractors_fy2024.json", "")

        print(f"Processing {agency_key}...")

        try:
            with open(filepath, "r") as f:
                full_data = json.load(f)

            contractors = full_data.get("contractors", [])
            total_contractors = len(contractors)

            # Determine appropriate preview size
            preview_size = top_n
            if agency_key == "defense":
                preview_size = min(25, total_contractors)  # Larger preview for Defense
            elif total_contractors < 5:
                preview_size = total_contractors  # Don't truncate tiny datasets

            # Create preview dataset
            preview_data = {
                "agency": full_data.get("agency"),
                "agency_name": full_data.get("agency_name"),
                "fiscal_year": full_data.get("fiscal_year"),
                "contractors": contractors[:preview_size],
                "totalResults": preview_size,
                "total_available": total_contractors,
                "is_preview": True,
                "preview_of": total_contractors,
                "fetchedAt": full_data.get("fetchedAt"),
                "cached": False,
            }

            # Save preview file
            preview_filename = f"{agency_key}_contractors_preview.json"
            preview_filepath = os.path.join(preview_dir, preview_filename)

            with open(preview_filepath, "w") as f:
                json.dump(preview_data, f, indent=2)

            # Get file size
            file_size = os.path.getsize(preview_filepath) / 1024  # KB

            summary["agencies"][agency_key] = {
                "total_contractors": total_contractors,
                "preview_size": preview_size,
                "preview_file_kb": round(file_size, 1),
                "reduction_pct": round((1 - preview_size / total_contractors) * 100, 1)
                if total_contractors > 0
                else 0,
            }
            summary["total_preview_size_kb"] += file_size

            print(f"  {total_contractors} contractors → {preview_size} preview ({file_size:.1f}KB)")

        except Exception as e:
            print(f"  Error processing {agency_key}: {e}")

    # Save summary
    summary_file = os.path.join(preview_dir, "preview_summary.json")
    if only and os.path.exists(summary_file):
        # Keep the existing summary (and its generated_at); add or replace only
        # the agencies written this run.
        with open(summary_file) as f:
            prior = json.load(f)
        prior["agencies"].update(summary["agencies"])
        prior["total_preview_size_kb"] = sum(a["preview_file_kb"] for a in prior["agencies"].values())
        summary = prior
    with open(summary_file, "w") as f:
        json.dump(summary, f, indent=2)

    print()
    print("=== PREVIEW GENERATION COMPLETE ===")
    print(f"Generated {len(summary['agencies'])} preview files")
    print(f"Total preview size: {summary['total_preview_size_kb']:.1f}KB")
    print(
        f"Average reduction: {sum(a['reduction_pct'] for a in summary['agencies'].values()) / len(summary['agencies']):.1f}%"
    )

    # Show size comparison
    largest_previews = sorted(
        summary["agencies"].items(), key=lambda x: x[1]["preview_file_kb"], reverse=True
    )[:3]
    print()
    print("Largest previews:")
    for agency, data in largest_previews:
        print(f"  {agency}: {data['preview_file_kb']}KB ({data['preview_size']} contractors)")

    return summary


def main():
    parser = argparse.ArgumentParser(description="Generate contractor preview files")
    parser.add_argument("--agency", action="append", default=[],
                        help="only this agency key (repeatable); others untouched")
    parser.add_argument(
        "--top-n",
        type=int,
        default=10,
        help="Number of top contractors for preview (default: 10)",
    )

    args = parser.parse_args()

    if args.top_n < 1 or args.top_n > 100:
        print("Error: --top-n must be between 1 and 100")
        return 1

    generate_preview_files(args.top_n, set(args.agency))
    return 0


if __name__ == "__main__":
    exit(main())
