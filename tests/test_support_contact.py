from pathlib import Path

from bs4 import BeautifulSoup

from app import app


def test_every_user_facing_page_includes_the_shared_support_contact():
    templates = Path(app.root_path) / "templates"
    pages = [path for path in templates.glob("*.html") if "</body>" in path.read_text().lower()]
    assert {"auth.html", "index.html", "planner.html", "workspace.html"} <= {path.name for path in pages}
    for page in pages:
        assert page.read_text().count('{% include "_support_contact.html" %}') == 1, page.name


def test_support_contact_visibly_links_to_the_mailbox_before_sign_in():
    with app.test_client() as client:
        for route in ("/login", "/register", "/forgot-password", "/resend-verification"):
            response = client.get(route)
            assert response.status_code == 200
            page = BeautifulSoup(response.data, "html.parser")
            links = page.select('footer a[href="mailto:support@gofurlong.com"]')
            assert [link.get_text(strip=True) for link in links] == ["support@gofurlong.com"]
