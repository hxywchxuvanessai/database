param(
    [string]$Database = 'data',
    [string]$Server = '127.0.0.1',
    [int]$Port = 5432,
    [string]$DatabaseUser = 'postgres',
    [string]$CsvDirectory = (Join-Path $env:USERPROFILE 'Downloads')
)

$ErrorActionPreference = 'Stop'
$psql = Get-ChildItem 'C:/Program Files/PostgreSQL/*/bin/psql.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
if (!$psql) {
    $psql = (Get-Command psql -ErrorAction SilentlyContinue).Source
}
if (!$psql) { throw '找不到 psql.exe。' }

$scratch = Join-Path ([IO.Path]::GetTempPath()) ('labor-repair-' + [guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $scratch
$previousEncoding = $env:PGCLIENTENCODING
try {
    Copy-Item -LiteralPath (Join-Path $CsvDirectory '違反勞動基準法單位.csv') -Destination (Join-Path $scratch 'labor.csv')
    Copy-Item -LiteralPath (Join-Path $CsvDirectory '違反職安法單位.csv') -Destination (Join-Path $scratch 'safety.csv')
    Copy-Item -LiteralPath (Join-Path $CsvDirectory '違反職災法單位.csv') -Destination (Join-Path $scratch 'accident.csv')
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '02_verify_counts.sql') -Destination (Join-Path $scratch 'verify.sql')
    $sql = @'
BEGIN;
SET LOCAL lock_timeout = '10s';
LOCK TABLE public.labor_standards_violations, public.occupational_safety_violations, public.occupational_accident_insurance_violations IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
    IF (SELECT count(*) FROM public.labor_standards_violations) <> 406
        OR EXISTS (SELECT 1 FROM public.occupational_safety_violations)
        OR EXISTS (SELECT 1 FROM public.occupational_accident_insurance_violations) THEN
        RAISE EXCEPTION 'Target tables differ from the screenshot (expected 406, 0, 0). No rows changed.';
    END IF;
END
$guard$;

CREATE TABLE public.labor_standards_violations_before_repair AS
SELECT * FROM public.labor_standards_violations;

DELETE FROM public.labor_standards_violations;

\copy public.labor_standards_violations ("主管機關", "公告日期", "處分日期", "處分字號", "事業單位名稱或負責人", "違法法規法條", "違反法規內容", "罰鍰金額", "備註說明") FROM 'labor.csv' WITH (FORMAT csv, HEADER MATCH, ENCODING 'UTF8')
\copy public.occupational_safety_violations ("主管機關", "公告日期", "處分日期", "處分字號", "事業單位名稱或負責人", "違法法規法條", "違反法規內容", "罰鍰金額", "職業災害之罹災人數", "職業災害之發生日期", "職業災害之發生地點", "備註說明") FROM 'safety.csv' WITH (FORMAT csv, HEADER MATCH, ENCODING 'UTF8')
\copy public.occupational_accident_insurance_violations ("主管機關", "公告日期", "處分日期", "處分字號", "事業單位名稱或負責人", "違法法規法條", "違反法規內容", "處分金額或滯納金", "備註說明") FROM 'accident.csv' WITH (FORMAT csv, HEADER MATCH, ENCODING 'UTF8')

DO $verify$
BEGIN
    IF (SELECT count(*) FROM public.labor_standards_violations) <> 80410 THEN
        RAISE EXCEPTION 'Unexpected row count in labor_standards_violations (expected 80410).';
    END IF;
    IF (SELECT count(*) FROM public.occupational_safety_violations) <> 83892 THEN
        RAISE EXCEPTION 'Unexpected row count in occupational_safety_violations (expected 83892).';
    END IF;
    IF (SELECT count(*) FROM public.occupational_accident_insurance_violations) <> 26827 THEN
        RAISE EXCEPTION 'Unexpected row count in occupational_accident_insurance_violations (expected 26827).';
    END IF;
END
$verify$;

\i verify.sql
COMMIT;
'@
    [IO.File]::WriteAllText((Join-Path $scratch 'repair.sql'), $sql, [Text.UTF8Encoding]::new($false))
    $env:PGCLIENTENCODING = 'UTF8'

    Push-Location -LiteralPath $scratch
    try {
        & $psql -X -v ON_ERROR_STOP=1 -h $Server -p $Port -U $DatabaseUser -d $Database -f repair.sql
        if ($LASTEXITCODE -ne 0) { throw '匯入失敗。請查看上方 PostgreSQL 錯誤訊息。' }
    } finally {
        Pop-Location
    }
} finally {
    $env:PGCLIENTENCODING = $previousEncoding
    foreach ($file in @('labor.csv', 'safety.csv', 'accident.csv', 'verify.sql', 'repair.sql')) {
        $path = Join-Path $scratch $file
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path }
    }
    Remove-Item -LiteralPath $scratch
}
