"""Add Casdoor usernames for platform-managed users."""
from alembic import op
import sqlalchemy as sa


revision = "0002_platform_users"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def _has_username_index(connection):
    inspector = sa.inspect(connection)
    return any(
        index["name"] == "uq_users_username" and index.get("unique")
        for index in inspector.get_indexes("users")
    )


def upgrade():
    connection = op.get_bind()
    inspector = sa.inspect(connection)
    columns = {column["name"] for column in inspector.get_columns("users")}
    if "username" not in columns:
        op.add_column("users", sa.Column("username", sa.String(length=39), nullable=True))
    if not _has_username_index(connection):
        op.create_index("uq_users_username", "users", ["username"], unique=True)


def downgrade():
    connection = op.get_bind()
    inspector = sa.inspect(connection)
    if "uq_users_username" in {index["name"] for index in inspector.get_indexes("users")}:
        op.drop_index("uq_users_username", table_name="users")
    if "username" in {column["name"] for column in sa.inspect(connection).get_columns("users")}:
        op.drop_column("users", "username")
