-- Finland lies behind the sea, and an old world opens it step by step, see 035. A new world starts
-- with everything open. Nobody has been there yet, because its cities come with this version.
INSERT INTO border (region) SELECT 'finland' WHERE EXISTS (SELECT FROM world);
