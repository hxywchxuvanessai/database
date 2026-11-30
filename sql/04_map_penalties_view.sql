-- Shared by the map and AI. Existing columns keep their names and types.
CREATE OR REPLACE VIEW public.penalties_raw AS
WITH source (employer_name, raw_date, decision_number, violated_law, fine_amount, violation_content, authority, category) AS (
    SELECT "事業單位名稱或負責人", "處分日期", "處分字號", "違法法規法條", "罰鍰金額", "違反法規內容", "主管機關", 'labor'::text
    FROM public.labor_standards_violations
    UNION ALL
    SELECT "事業單位名稱或負責人", "處分日期", "處分字號", "違法法規法條", "罰鍰金額", "違反法規內容", "主管機關", 'equality'::text
    FROM public.gender_equality_violations
    UNION ALL
    SELECT "事業單位名稱或負責人", "處分日期", "處分字號", "違法法規法條", NULL::text, "違反法規內容", "主管機關", 'employment'::text
    FROM public.employment_service_violations
    UNION ALL
    SELECT "事業單位名稱或負責人", "處分日期", "處分字號", "違法法規法條", NULL::text, "違反法規內容", "主管機關", 'promotion'::text
    FROM public.employment_promotion_violations
    UNION ALL
    SELECT "事業單位名稱或負責人", "處分日期", "處分字號", "違法法規法條", "罰鍰金額", "違反法規內容", "主管機關", 'safety'::text
    FROM public.occupational_safety_violations
    UNION ALL
    SELECT "事業單位名稱或負責人", "處分日期", "處分字號", "違法法規法條", "處分金額或滯納金", "違反法規內容", "主管機關", 'insurance'::text
    FROM public.occupational_accident_insurance_violations
    UNION ALL
    SELECT "事業單位名稱", "處分日期", "處分書文號", "違反法令條款", "罰鍰金額", "違反法規內容", NULL::text, 'labor'::text
    FROM public.labor_standards_new
), normalized AS (
    SELECT *,
           CASE
               WHEN btrim(raw_date) ~ '^[0-9]{8}$' THEN btrim(raw_date)
               WHEN btrim(raw_date) ~ '^[0-9]{7}$'
                   THEN (left(btrim(raw_date), 3)::integer + 1911)::text || right(btrim(raw_date), 4)
               WHEN btrim(raw_date) ~ '^[0-9]{4}[-/][0-9]{2}[-/][0-9]{2}$'
                   THEN translate(btrim(raw_date), '-/', '')
           END AS date_digits
    FROM source
)
SELECT employer_name,
       substr(date_digits, 1, 4) || '-' || substr(date_digits, 5, 2) || '-' || substr(date_digits, 7, 2) AS decision_on,
       decision_number, violated_law, fine_amount,
       violation_content, authority, category,
       btrim(regexp_replace(btrim(employer_name), '[(（][^()（）]*[)）]$', '')) AS employer_key
FROM normalized;
