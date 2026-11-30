#!/usr/bin/env python3
"""
Shared utilities for USASpending.gov API access.

Consolidates common patterns across fetch scripts:
- Agency code mapping
- HTTP client setup with proper headers
- JSON parsing and error handling
- Rate limiting and retry logic
- Output file standardization
"""

import json
import os
import sys
import time
import urllib.request
from datetime import datetime
from urllib.error import HTTPError, URLError

# agency key -> USASpending toptier code for the 24 CFO Act agencies, a view
# of data/cfo_act_agencies.json (batch B7 of [internal note, not in this copy]). Until
# 2026-10-05 this was a hand map of 15 that keyed Agriculture as 'usda'; the
# key is now the canonical 'ag'. DHS is 070 here: 024 (used until 2026-09-29)
# is OPM in USASpending and DHS only in OMB's budget-authority numbering,
# which extract_budauth.py uses.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cfo_act  # noqa: E402

AGENCY_CODES = cfo_act.toptier_map()

# Reverse mapping for code -> name lookups
AGENCY_NAMES = {code: name for name, code in AGENCY_CODES.items()}


class USASpendingClient:
    """HTTP client for USASpending.gov API with rate limiting and error handling."""

    def __init__(self, delay=0.5, timeout=30, user_agent=None):
        """
        Initialize client.

        Args:
            delay (float): Seconds to wait between requests
            timeout (int): Request timeout in seconds
            user_agent (str): Custom User-Agent header
        """
        self.delay = delay
        self.timeout = timeout
        self.user_agent = user_agent or "FORM-Research-Tool/1.0 (Educational-Use)"
        self.last_request = 0

    def get_json(self, url, max_retries=3):
        """
        Fetch JSON from URL with rate limiting and retries.

        Args:
            url (str): API endpoint URL
            max_retries (int): Maximum retry attempts

        Returns:
            dict: Parsed JSON response

        Raises:
            URLError: If request fails after retries
        """
        # Rate limiting
        elapsed = time.time() - self.last_request
        if elapsed < self.delay:
            time.sleep(self.delay - elapsed)

        for attempt in range(max_retries + 1):
            try:
                request = urllib.request.Request(url)
                request.add_header("User-Agent", self.user_agent)
                request.add_header("Accept", "application/json")

                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    data = json.loads(response.read())
                    self.last_request = time.time()
                    return data

            except (URLError, HTTPError, json.JSONDecodeError) as e:
                if attempt == max_retries:
                    raise URLError(f"Failed after {max_retries} retries: {e}")

                # Exponential backoff
                wait_time = (2**attempt) * self.delay
                print(f"Request failed (attempt {attempt + 1}), retrying in {wait_time:.1f}s: {e}")
                time.sleep(wait_time)

        self.last_request = time.time()


def save_json_output(data, output_path, pretty=True):
    """
    Save data as JSON with consistent formatting.

    Args:
        data: Data to serialize
        output_path (str): Output file path
        pretty (bool): Use pretty printing
    """
    os.makedirs(os.path.dirname(output_path), exist_ok=True)

    with open(output_path, "w") as f:
        if pretty:
            json.dump(data, f, indent=2, separators=(",", ": "))
        else:
            json.dump(data, f, separators=(",", ":"))

    print(f"Saved: {output_path}")


def add_metadata(data, source_url=None, script_name=None):
    """
    Add standard metadata fields to output data.

    Args:
        data (dict): Data to enhance
        source_url (str): Source API URL
        script_name (str): Name of the fetching script

    Returns:
        dict: Data with metadata added
    """
    if isinstance(data, dict):
        data["_metadata"] = {
            "fetched_at": datetime.now().isoformat(),
            "source_url": source_url,
            "script_name": script_name or "unknown",
            "api_base": "https://api.usaspending.gov",
        }

    return data


def paginate_search(client, base_url, page_size=50, max_pages=None):
    """
    Handle paginated search endpoints.

    Args:
        client (USASpendingClient): HTTP client
        base_url (str): Base URL without page parameter
        page_size (int): Records per page
        max_pages (int): Maximum pages to fetch (None = unlimited)

    Yields:
        dict: Each page of results
    """
    page = 1
    total_pages = float("inf")

    while page <= total_pages and (max_pages is None or page <= max_pages):
        # Add pagination parameters
        separator = "&" if "?" in base_url else "?"
        url = f"{base_url}{separator}limit={page_size}&page={page}"

        try:
            data = client.get_json(url)

            # Update total pages from response
            if "page_metadata" in data:
                total_pages = data["page_metadata"].get("total_pages", 1)
            elif "results" in data and len(data["results"]) < page_size:
                # Last page detection for endpoints without page_metadata
                total_pages = page

            yield data
            page += 1

        except Exception as e:
            print(f"Pagination failed at page {page}: {e}")
            break


def normalize_agency_name(name_or_code):
    """
    Normalize agency identifier to canonical name.

    Args:
        name_or_code (str): Agency name or code

    Returns:
        str: Canonical agency name, or None if not found
    """
    # Try as direct name first
    if name_or_code.lower() in AGENCY_CODES:
        return name_or_code.lower()

    # Try as code
    if name_or_code in AGENCY_NAMES:
        return AGENCY_NAMES[name_or_code]

    # Try fuzzy matching
    name_lower = name_or_code.lower()
    for agency_name in AGENCY_CODES:
        if name_lower in agency_name or agency_name in name_lower:
            return agency_name

    return None


def get_agency_code(agency_name):
    """Get USASpending toptier code for agency name."""
    return AGENCY_CODES.get(agency_name.lower())


def get_agency_name(agency_code):
    """Get canonical agency name for USASpending toptier code."""
    return AGENCY_NAMES.get(agency_code)
