#!/usr/bin/env python3
"""
Centralized Contractor Name Normalization Utility

This module provides a single source of truth for contractor name normalization
across the TSC platform. It consolidates 5 inconsistent normalization functions
found across different scripts and provides systematic entity resolution.

Usage:
    from contractor_normalizer import ContractorNormalizer

    normalizer = ContractorNormalizer()
    canonical = normalizer.normalize_name("GENERAL DYNAMICS INFORMATION TECHNOLOGY, INC.")
    entity_id = normalizer.generate_entity_id(canonical)
"""

import hashlib
import logging
import math
import re
from dataclasses import dataclass, field
from typing import Dict, List, Set


@dataclass
class ContractorEntity:
    """Represents a consolidated contractor entity."""

    entity_id: str
    canonical_name: str
    raw_names: List[str]
    total_spending: float = 0.0
    contract_count: int = 0
    confidence_score: float = 1.0
    agencies: Set[str] = field(default_factory=set)


class ContractorNormalizer:
    """Centralized contractor name normalization and entity resolution."""

    def __init__(self):
        self.logger = logging.getLogger(__name__)

        # Business suffix mappings (most comprehensive found across TSC scripts)
        self.suffix_mappings = {
            # Corporation variations
            " CORPORATION": " CORP",
            " CORP.": " CORP",
            " CORP.,": " CORP",
            " CORP,": " CORP",
            # Incorporated variations
            " INCORPORATED": " INC",
            " INC.": " INC",
            " INC.,": " INC",
            " INC,": " INC",
            # Company variations
            " COMPANY": " CO",
            " CO.": " CO",
            " CO.,": " CO",
            " CO,": " CO",
            # Limited variations
            " LIMITED": " LTD",
            " LTD.": " LTD",
            " LTD.,": " LTD",
            " LTD,": " LTD",
            # LLC variations
            " LIMITED LIABILITY COMPANY": " LLC",
            " L.L.C.": " LLC",
            " L.L.C": " LLC",
            " LLC.": " LLC",
            " LLC,": " LLC",
            # Limited Partnership
            " LIMITED PARTNERSHIP": " LP",
            " L.P.": " LP",
            " L.P": " LP",
            " LP.": " LP",
            " LP,": " LP",
            # Professional variations
            " PROFESSIONAL CORPORATION": " PC",
            " P.C.": " PC",
            " PROFESSIONAL ASSOCIATION": " PA",
            " P.A.": " PA",
            # International/Foreign
            " INTERNATIONAL": " INTL",
            " INTL.": " INTL",
            # Government contracting specific
            " TECHNOLOGIES": " TECH",
            " TECHNOLOGY": " TECH",
            " SYSTEMS": " SYS",
            " SOLUTIONS": " SOL",
            " SERVICES": " SVC",
            " ENTERPRISES": " ENT",
            " AEROSPACE": " AERO",
        }

        # Punctuation patterns to remove/standardize
        self.punctuation_patterns = [
            (r"[.,;:]", ""),  # Remove periods, commas, semicolons, colons
            (r'["\']', ""),  # Remove quotes
            (r"[-–—]", " "),  # Replace dashes with spaces
            (r"[()[\]{}]", ""),  # Remove brackets and parentheses
            (r"&", " AND "),  # Replace ampersand with AND
            (r"\s+", " "),  # Multiple spaces to single space
        ]

        # Common abbreviation expansions (applied after suffix normalization)
        self.abbreviation_expansions = {
            " & ": " AND ",
            " INFO ": " INFORMATION ",
            " TECH ": " TECHNOLOGY ",
            " SYS ": " SYSTEMS ",
            " SOL ": " SOLUTIONS ",
            " SVC ": " SERVICES ",
            " INTL ": " INTERNATIONAL ",
        }

        # Words to remove (common noise)
        self.noise_words = {"THE", "A", "AN", "OF", "FOR", "IN", "ON", "AT", "TO", "BY"}

        # normalize_name is a pure function of its input, and build_entity_mapping
        # compares every new name against the entities so far. Remembering results
        # turns that from hours into minutes on the Defense files.
        self._normalized: Dict[str, str] = {}
        self._tokens: Dict[str, Set[str]] = {}

    def normalize_name(self, raw_name: str) -> str:
        """Remembering wrapper around _normalize_name."""
        if not raw_name or not isinstance(raw_name, str):
            return ""
        cached = self._normalized.get(raw_name)
        if cached is None:
            cached = self._normalized[raw_name] = self._normalize_name(raw_name)
        return cached

    def _tokens_of(self, normalized: str) -> Set[str]:
        cached = self._tokens.get(normalized)
        if cached is None:
            cached = self._tokens[normalized] = set(normalized.split())
        return cached

    def _index_words(self, canonical_name: str) -> Set[str]:
        """Words assess_similarity compares; two names with none match only each other."""
        return self._tokens_of(self.normalize_name(canonical_name)) or {""}

    def _normalize_name(self, raw_name: str) -> str:
        """
        Normalize contractor name using comprehensive rules.

        Args:
            raw_name: Raw contractor name from USASpending.gov or other source

        Returns:
            Canonical normalized name suitable for entity resolution
        """
        if not raw_name or not isinstance(raw_name, str):
            return ""

        # Start with uppercase and strip whitespace
        normalized = raw_name.upper().strip()

        # Apply punctuation patterns
        for pattern, replacement in self.punctuation_patterns:
            normalized = re.sub(pattern, replacement, normalized)

        # Apply business suffix mappings (longest first to avoid conflicts)
        sorted_suffixes = sorted(
            self.suffix_mappings.items(), key=lambda x: len(x[0]), reverse=True
        )
        for old_suffix, new_suffix in sorted_suffixes:
            if normalized.endswith(old_suffix):
                normalized = normalized[: -len(old_suffix)] + new_suffix
                break  # Only apply first match

        # Apply abbreviation expansions
        for abbrev, expansion in self.abbreviation_expansions.items():
            normalized = normalized.replace(abbrev, expansion)

        # Remove noise words (handle "THE" at beginning specially)
        words = normalized.split()
        if len(words) > 1:
            # Remove leading "THE" if present
            if words[0] == "THE":
                words = words[1:]

            # Remove other noise words from middle positions
            if len(words) > 3:
                filtered_words = []
                for i, word in enumerate(words):
                    if word in self.noise_words and word != "THE" and 0 < i < len(words) - 1:
                        continue  # Skip noise word if not first/last
                    filtered_words.append(word)
                words = filtered_words

            normalized = " ".join(words)

        # Final cleanup: multiple spaces to single, strip
        normalized = re.sub(r"\s+", " ", normalized).strip()

        return normalized

    def generate_entity_id(self, canonical_name: str) -> str:
        """
        Generate deterministic entity ID from canonical name.

        Args:
            canonical_name: Normalized contractor name

        Returns:
            Unique entity identifier (contractor_abc123def456)
        """
        if not canonical_name:
            return "contractor_unknown"

        # Use SHA256 hash for deterministic, unique IDs
        name_hash = hashlib.sha256(canonical_name.encode("utf-8")).hexdigest()
        return f"contractor_{name_hash[:12]}"  # 12-character suffix

    def assess_similarity(self, name1: str, name2: str) -> float:
        """
        Calculate similarity score between two contractor names.

        Uses multiple similarity metrics for robust matching.

        Args:
            name1, name2: Contractor names to compare

        Returns:
            Similarity score between 0.0 and 1.0
        """
        if not name1 or not name2:
            return 0.0

        # Normalize both names
        norm1 = self.normalize_name(name1)
        norm2 = self.normalize_name(name2)

        # Exact match after normalization
        if norm1 == norm2:
            return 1.0

        # Jaccard similarity on word tokens
        words1 = self._tokens_of(norm1)
        words2 = self._tokens_of(norm2)

        if not words1 or not words2:
            return 0.0

        intersection = len(words1.intersection(words2))
        union = len(words1.union(words2))
        jaccard_score = intersection / union if union > 0 else 0.0

        # Simple edit distance approximation
        max_len = max(len(norm1), len(norm2))
        if max_len == 0:
            return 1.0

        # Levenshtein-like score (simplified)
        min_len = min(len(norm1), len(norm2))
        common_prefix = 0
        for i in range(min_len):
            if norm1[i] == norm2[i]:
                common_prefix += 1
            else:
                break

        prefix_score = common_prefix / max_len

        # Weighted combination
        return 0.6 * jaccard_score + 0.4 * prefix_score

    def build_entity_mapping(
        self, contractor_list: List[Dict], similarity_threshold: float = 0.8
    ) -> Dict[str, ContractorEntity]:
        """
        Build mapping from raw contractor names to consolidated entities.

        Args:
            contractor_list: List of contractor records with 'name' field
            similarity_threshold: Minimum similarity for entity matching

        Returns:
            Dictionary mapping entity_id to ContractorEntity objects
        """
        entities = {}
        name_to_entity = {}  # Track which entity each raw name belongs to

        # A score is 0.6 * jaccard + 0.4 * prefix, and prefix is at most 1, so a
        # match needs jaccard >= min_jaccard. Then a name of k words shares at least
        # needed = ceil(min_jaccard * k) words with any match, so any k - needed + 1
        # of its words include a shared one. Looking up only the rarest of those
        # skips the long INC and LLC lists and cannot miss a match. Candidates are
        # scored in creation order, so ties resolve as in a full scan.
        all_entities: List[ContractorEntity] = []
        entities_by_word: Dict[str, List[int]] = {}
        min_jaccard = (similarity_threshold - 0.4) / 0.6 - 1e-9
        use_word_index = min_jaccard > 0

        self.logger.info(f"Building entity mapping for {len(contractor_list)} contractors...")

        for record in contractor_list:
            raw_name = record.get("name") or record.get("contractor_name", "")
            if not raw_name:
                continue

            canonical_name = self.normalize_name(raw_name)
            entity_id = self.generate_entity_id(canonical_name)

            # Check if this entity already exists
            if entity_id in entities:
                # Add this raw name to existing entity
                entity = entities[entity_id]
                if raw_name not in entity.raw_names:
                    entity.raw_names.append(raw_name)

                # Update spending/counts if available (handle both field name formats)
                if "total_spending" in record:
                    entity.total_spending += float(record["total_spending"])
                elif "amount" in record:
                    entity.total_spending += float(record["amount"])

                if "contract_count" in record:
                    entity.contract_count += int(record["contract_count"])
                elif "contracts" in record:
                    entity.contract_count += int(record["contracts"])

                if "agency" in record:
                    entity.agencies.add(record["agency"])

            else:
                # Check for similar existing entities (fuzzy matching)
                best_match = None
                best_score = 0.0

                if use_word_index:
                    words = self._index_words(canonical_name)
                    needed = math.ceil(min_jaccard * len(words))
                    rarest = sorted(words, key=lambda w: len(entities_by_word.get(w, ())))
                    positions = set()
                    for word in rarest[: len(words) - needed + 1]:
                        positions.update(entities_by_word.get(word, ()))
                    candidates = [all_entities[i] for i in sorted(positions)]
                else:
                    candidates = all_entities

                for existing_entity in candidates:
                    score = self.assess_similarity(canonical_name, existing_entity.canonical_name)
                    if score >= similarity_threshold and score > best_score:
                        best_match = existing_entity
                        best_score = score

                if best_match:
                    # Merge with existing entity
                    if raw_name not in best_match.raw_names:
                        best_match.raw_names.append(raw_name)

                    # Update spending/counts (handle both field name formats)
                    if "total_spending" in record:
                        best_match.total_spending += float(record["total_spending"])
                    elif "amount" in record:
                        best_match.total_spending += float(record["amount"])

                    if "contract_count" in record:
                        best_match.contract_count += int(record["contract_count"])
                    elif "contracts" in record:
                        best_match.contract_count += int(record["contracts"])

                    if "agency" in record:
                        best_match.agencies.add(record["agency"])

                    # Update confidence based on match quality
                    best_match.confidence_score = min(best_match.confidence_score, best_score)

                else:
                    # Create new entity (handle both field name formats)
                    spending = float(record.get("total_spending") or record.get("amount", 0))
                    contracts = int(record.get("contract_count") or record.get("contracts", 0))

                    entities[entity_id] = ContractorEntity(
                        entity_id=entity_id,
                        canonical_name=canonical_name,
                        raw_names=[raw_name],
                        total_spending=spending,
                        contract_count=contracts,
                        confidence_score=1.0,
                        agencies={record["agency"]} if "agency" in record else set(),
                    )
                    all_entities.append(entities[entity_id])
                    for word in self._index_words(canonical_name):
                        entities_by_word.setdefault(word, []).append(len(all_entities) - 1)

            # Track mapping from raw name to entity
            name_to_entity[raw_name] = entities.get(entity_id, entities[next(reversed(entities))])

        self.logger.info(
            f"Consolidated {len(contractor_list)} records into {len(entities)} entities"
        )

        # Log top consolidations
        multi_name_entities = [e for e in entities.values() if len(e.raw_names) > 1]
        multi_name_entities.sort(key=lambda e: len(e.raw_names), reverse=True)

        if multi_name_entities:
            self.logger.info("Top consolidations:")
            for entity in multi_name_entities[:10]:
                self.logger.info(f"  {entity.canonical_name}: {len(entity.raw_names)} variants")

        return entities

    def validate_known_cases(self) -> bool:
        """
        Validate normalization against known duplicate cases.

        Returns:
            True if all known cases normalize correctly
        """
        test_cases = [
            # General Dynamics IT case from a PI's email
            [
                "GENERAL DYNAMICS INFORMATION TECHNOLOGY, INC.",
                "GENERAL DYNAMICS INFORMATION TECHNOLOGY INC.",
                "General Dynamics Information Technology Inc",
                "GENERAL DYNAMICS INFO TECH INC",
            ],
            # Other common patterns
            [
                "LOCKHEED MARTIN CORPORATION",
                "LOCKHEED MARTIN CORP.",
                "LOCKHEED MARTIN CORP",
            ],
            ["BOEING COMPANY", "BOEING CO.", "THE BOEING COMPANY"],
        ]

        all_passed = True

        for test_group in test_cases:
            canonical_names = [self.normalize_name(name) for name in test_group]
            entity_ids = [self.generate_entity_id(name) for name in canonical_names]

            # All should have same entity ID
            if len(set(entity_ids)) != 1:
                self.logger.error(f"FAILED: {test_group} -> {entity_ids}")
                all_passed = False
            else:
                self.logger.info(f"PASSED: {test_group[0]} -> {canonical_names[0]}")

        return all_passed


def main():
    """Test the contractor normalizer with known cases."""
    import logging

    logging.basicConfig(level=logging.INFO)

    normalizer = ContractorNormalizer()

    # Test known cases
    print("Testing contractor normalization...")
    success = normalizer.validate_known_cases()

    if success:
        print("✅ All validation cases passed!")
    else:
        print("❌ Some validation cases failed!")

    # Test specific General Dynamics case
    gdit_variants = [
        "GENERAL DYNAMICS INFORMATION TECHNOLOGY, INC.",
        "GENERAL DYNAMICS INFORMATION TECHNOLOGY INC.",
        "General Dynamics Information Technology Inc",
    ]

    print("\n🧪 Testing General Dynamics IT consolidation:")
    for variant in gdit_variants:
        canonical = normalizer.normalize_name(variant)
        entity_id = normalizer.generate_entity_id(canonical)
        print(f"  '{variant}' -> '{canonical}' -> {entity_id}")

    # Check they all resolve to same entity
    entity_ids = [
        normalizer.generate_entity_id(normalizer.normalize_name(v)) for v in gdit_variants
    ]
    if len(set(entity_ids)) == 1:
        print("✅ All General Dynamics variants resolve to same entity!")
    else:
        print("❌ General Dynamics variants resolve to different entities!")


if __name__ == "__main__":
    main()
