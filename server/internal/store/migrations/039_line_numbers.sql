-- The first plane of a company is number 1 also if it has a train. What is there already keeps its number.
ALTER TABLE carrier
    DROP CONSTRAINT carrier_company_id_number_key,
    ADD UNIQUE (company_id, line, number);
