from pathlib import Path
import unittest

MIGRATION = Path("supabase/migrations/20261127120000_add_role_radar_job_marks.sql")


class JobMarksMigrationTests(unittest.TestCase):
    def test_marks_are_private_per_allowlisted_account(self):
        sql = MIGRATION.read_text()
        self.assertIn("create table if not exists public.role_radar_job_marks", sql)
        self.assertIn("primary key (user_id, job_id)", sql)
        self.assertIn("check (status in ('saved', 'applied', 'hidden'))", sql)
        self.assertIn("enable row level security", sql)
        self.assertIn('create policy "Allowed users manage own job marks"', sql)
        self.assertEqual(sql.count("(select auth.uid()) = user_id and public.role_radar_access_allowed()"), 2)


if __name__ == "__main__":
    unittest.main()
