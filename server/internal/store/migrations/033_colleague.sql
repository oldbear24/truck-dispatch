-- Colleague, the dog, can ride along with a vehicle of his company.

-- See 018.
LOCK TABLE truck, company;

ALTER TABLE company ADD COLUMN dog_truck bigint REFERENCES truck; -- null while he is at home
