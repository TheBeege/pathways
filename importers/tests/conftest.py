import os

import pytest

from pathways_import.db import guard_test_database_url


def database_url() -> str:
    """TEST_DATABASE_URL, or skip. Refuses (exits) for any database not named *_test."""
    url = guard_test_database_url(os.environ.get("TEST_DATABASE_URL"))
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    return url
