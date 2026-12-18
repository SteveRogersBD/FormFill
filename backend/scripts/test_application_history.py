from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from app import create_app


class ApplicationHistoryTest(TestCase):
    def setUp(self):
        self.client = create_app().test_client()
        self.owner = str(uuid4())
        self.application_id = str(uuid4())
        self.resume = {"id": str(uuid4()), "name": "Engineering resume"}
        self.letter = {"id": str(uuid4()), "name": "Engineering letter"}
        self.headers = {"Authorization": "Bearer test-token"}
        self.details = {
            "questions": [
                {
                    "field_id": "frame-0-essay",
                    "question": "Why are you interested?",
                    "section": "",
                    "answer": "My exact answer.",
                }
            ],
            "resume_version": self.resume,
            "cover_letter_version": self.letter,
        }
        versions = {
            self.resume["id"]: {
                "id": self.resume["id"],
                "kind": "resume",
                "name": "Renamed",
            },
            self.letter["id"]: {
                "id": self.letter["id"],
                "kind": "cover_letter",
                "name": "Renamed",
            },
        }
        self.enterContext(
            patch("applyai_api.db.auth.get_user", return_value={"id": self.owner})
        )

        def read_version(method, path, *, token, params):
            version = versions.get(params["id"].removeprefix("eq."))
            return [version] if token == "test-token" and version else []

        self.enterContext(
            patch("applyai_api.db.documents.api_request", side_effect=read_version)
        )
        self.rest = self.enterContext(patch("applyai_api.db.applications.api_request"))

    def test_creates_and_returns_a_snapshot_with_both_version_names(self):
        row = {"id": self.application_id, "details": self.details}
        self.rest.return_value = [row]
        response = self.client.post(
            "/api/applications",
            headers=self.headers,
            json={
                "company": "Example",
                "role": "Engineer",
                "url": "https://example.test/apply",
                "status": "submitted",
                "details": self.details,
            },
        )
        self.assertEqual(response.status_code, 201, response.json)
        self.assertEqual(self.rest.call_args.kwargs["json"]["details"], self.details)
        history = self.client.get("/api/applications", headers=self.headers)
        self.assertEqual(history.json["applications"], [row])

    def test_existing_history_can_receive_details_and_keep_them_on_status_changes(self):
        self.rest.return_value = [{"id": self.application_id, "details": self.details}]
        endpoint = f"/api/applications/{self.application_id}"
        saved = self.client.patch(
            endpoint,
            headers=self.headers,
            json={"status": "submitted", "details": self.details},
        )
        self.assertEqual(saved.status_code, 200, saved.json)
        self.assertEqual(self.rest.call_args.kwargs["json"]["details"], self.details)
        status = self.client.patch(
            endpoint, headers=self.headers, json={"status": "interview"}
        )
        self.assertEqual(status.status_code, 200, status.json)
        self.assertEqual(self.rest.call_args.kwargs["json"], {"status": "interview"})

    def test_keeps_an_optional_job_description_with_details(self):
        details = {**self.details, "job_description": "Full job description."}
        row = {"id": self.application_id, "details": details}
        self.rest.return_value = [row]
        response = self.client.patch(
            f"/api/applications/{self.application_id}",
            headers=self.headers,
            json={"status": "submitted", "details": details},
        )
        self.assertEqual(response.status_code, 200, response.json)
        self.assertEqual(self.rest.call_args.kwargs["json"]["details"], details)
        rejected = self.client.patch(
            f"/api/applications/{self.application_id}",
            headers=self.headers,
            json={"status": "submitted", "details": {**self.details, "job_description": "x" * 35_001}},
        )
        self.assertEqual(rejected.status_code, 400, rejected.json)

    def test_rejects_a_missing_version_or_a_version_of_the_wrong_kind(self):
        for version in ({"id": str(uuid4()), "name": "Other user's file"}, self.letter):
            with self.subTest(version=version):
                rejected = self.client.patch(
                    f"/api/applications/{self.application_id}",
                    headers=self.headers,
                    json={
                        "status": "submitted",
                        "details": {**self.details, "resume_version": version},
                    },
                )
                self.assertEqual(rejected.status_code, 400, rejected.json)
                self.rest.assert_not_called()
