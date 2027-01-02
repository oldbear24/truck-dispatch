-- The CB radio: what players say to each other on the road. What the drivers of the game say is not
-- stored, because every vehicle only hears it once. There is no money in it, and nothing else changes.

-- See 018.
LOCK TABLE truck, company;

CREATE TABLE cb_sentence (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    key        uuid NOT NULL UNIQUE, -- of the request, so that a second click says nothing
    company_id bigint NOT NULL REFERENCES company,
    truck_id   bigint NOT NULL REFERENCES truck,
    say        text NOT NULL,
    at         timestamptz NOT NULL,
    about      text, -- the traffic jam or the breakdown that a warning is about
    is_thanked boolean NOT NULL, -- a true warning that is new, which counts in the Notebook
    answer     jsonb NOT NULL -- of a driver of the game, only for the company that has said it
);
CREATE INDEX cb_sentence_company ON cb_sentence (company_id, id);

-- Which vehicles were near enough at that moment.
CREATE TABLE cb_hears (
    sentence_id bigint NOT NULL REFERENCES cb_sentence,
    truck_id    bigint NOT NULL REFERENCES truck,
    company_id  bigint NOT NULL REFERENCES company, -- of that vehicle
    PRIMARY KEY (sentence_id, truck_id)
);
CREATE INDEX cb_hears_company ON cb_hears (company_id, sentence_id);
CREATE INDEX cb_hears_truck ON cb_hears (truck_id, sentence_id);
