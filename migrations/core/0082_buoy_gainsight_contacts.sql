-- Historical Person and Company Person fields belong to the existing contact.
ALTER TABLE buoy_customer_people ADD COLUMN gainsight_json TEXT CHECK(gainsight_json IS NULL OR json_valid(gainsight_json));

-- Active and former affiliations both follow the company's data custody.
CREATE TRIGGER buoy_gainsight_company_erasure BEFORE DELETE ON buoy_accounts
BEGIN
 UPDATE buoy_customer_people SET
  gainsight_json=json_set(gainsight_json,'$.memberships',json((
   SELECT json_group_array(json(value)) FROM json_each(gainsight_json,'$.memberships')
    WHERE json_extract(value,'$.accountId')<>OLD.id
  ))),revision=lower(hex(randomblob(16)))
 WHERE EXISTS(SELECT 1 FROM json_each(gainsight_json,'$.memberships') WHERE json_extract(value,'$.accountId')=OLD.id);
END;

CREATE TRIGGER buoy_gainsight_held_affiliation BEFORE DELETE ON buoy_accounts
WHEN EXISTS(
 SELECT 1 FROM buoy_privacy_holds h JOIN buoy_customer_people p ON p.id=h.person_id, json_each(p.gainsight_json,'$.memberships') m
  WHERE json_extract(m.value,'$.accountId')=OLD.id
)
BEGIN SELECT RAISE(ABORT,'Account contains held Gainsight affiliations'); END;
