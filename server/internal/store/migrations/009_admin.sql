-- Recovery codes let players set a new password without e-mail. Only a hash is
-- stored. It is null for players who have not created a code yet.
ALTER TABLE account ADD COLUMN recovery_hash bytea;
