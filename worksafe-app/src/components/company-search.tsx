import { Link, router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import CompanyMap from '@/components/company-map';
import CompanyModal from '@/components/company-modal';
import InvestigatorRunner from '@/components/investigator-runner';
import { getInvestigator } from '@/components/investigator';
import { setPendingFocus, takePendingFocus } from '@/components/map-focus';
import { C, F, R, riskBadge, riskFill, riskKey } from '../../constants/theme';
const base = Platform.OS === 'web' ? '' : (process.env.EXPO_PUBLIC_WORKSAFE_URL ?? '').replace(/\/$/, '');
const aiEndpoint = base + '/api/analyze-company';
const canLoadMap = Platform.OS === 'web' || /^https?:\/\/[^\s/]+$/i.test(base);
const defaultAdvicePrompt = '請挑一筆有寫原因的裁罰，用白話告訴我：當時發生了什麼事？為什麼被罰？';
type AnalysisField = 'summary' | 'violation_types' | 'penalty_explanation' | 'risk_analysis' | 'job_seeker_advice' | 'conclusion';
type PenaltyCase = {
  id: string;
  employer?: string;
  authority?: string;
  fine?: number | string | null;
  date?: string;
  number?: string;
  law?: string;
  content?: string;
  article_notes?: { title: string; summary: string; url: string }[];
};
type AnswerSource = PenaltyCase & { reference: number };
type Analysis = { status: 'success' | 'partial_success' | 'no_records' | 'record_advice'; record_count: number; risk?: { score: number; level: string; case_count: number } | null; records?: Record<string, unknown>[]; penalty_cases?: PenaltyCase[]; warning: string | null; answer?: { text: string; sources: AnswerSource[] } | null; analysis: Record<AnalysisField, string>; };
type SubmittedReply = { company: string; question: string; answer?: string; sources?: AnswerSource[] };
function normName(v: string) { return v.replace(/\s*[(（][^()（）]*[)）]\s*$/g, '').replace(/\s+/g, '').trim(); }
function extractCandidates(result: Analysis, fallbackName: string): string[] {
  const names = new Set<string>();
  for (const r of result.records ?? []) {
    const raw = r['事業單位名稱或負責人'] ?? r['事業單位名稱'] ?? r['公司名稱'] ?? r['company_name'] ?? r['name'];
    if (typeof raw === 'string' && raw.trim()) names.add(raw.trim());
  }
  if (names.size === 0 && result.record_count > 0 && fallbackName.trim()) names.add(fallbackName.trim());
  return Array.from(names);
}
function extractAddress(result: Analysis | undefined, targetCompany: string): string {
  const cleanTarget = normName(targetCompany);
  let firstAddr = '';
  for (const r of result?.records ?? []) {
    const addr = String(r['business_address'] ?? r['公司地址'] ?? r['地址'] ?? '').trim();
    if (!addr) continue;
    if (!firstAddr) firstAddr = addr;
    const rawName = String(r['事業單位名稱或負責人'] ?? r['事業單位名稱'] ?? r['公司名稱'] ?? r['company_name'] ?? '').trim();
    if (cleanTarget && (normName(rawName) === cleanTarget || normName(rawName).includes(cleanTarget) || cleanTarget.includes(normName(rawName)))) {
      return addr;
    }
  }
  return firstAddr;
}
async function fetchCompanyAddress(target: string) {
  if (!base || !target.trim()) return "";
  const norm = (v: string) => v.replace(/\s*[\(\uFF08][^\)\uFF09]*[\)\uFF09]\s*$/g, "").replace(/\s+/g, "").trim();
  for (const q of Array.from(new Set([norm(target), target.trim()]))) {
    const r = await fetch(base + "/api/penalties?q=" + encodeURIComponent(q));
    if (!r.ok) continue;
    const d = await r.json();
    const rows = Array.isArray(d) ? d : (d.records || d.data || []);
    const m = rows.find((x: any) => String(x.business_address || x["\u516c\u53f8\u5730\u5740"] || x["\u5730\u5740"] || "").trim()) || rows[0];
    const a = m ? String(m.business_address || m["\u516c\u53f8\u5730\u5740"] || m["\u5730\u5740"] || m.address || m.addr || "").trim() : "";
    if (a) return a;
  }
  return "";
}

// 海報風格的區塊標題：英文小標（Space Mono）＋中文標題
function SectionTitle({ en, zh }: { en: string; zh: string }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={styles.eyebrow}>{en}</Text>
      <Text accessibilityRole='header' style={styles.heading}>{zh}</Text>
    </View>
  );
}

function CaseCard({ item, company }: { item: PenaltyCase; company: string }) {
  const [expanded, setExpanded] = useState(false);
  const [answer, setAnswer] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function explain() {
    if (pending.current || answer) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailure('');
    try {
      const response = await fetch(aiEndpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ company_name: company, case_id: item.id, advice_prompt: '只解釋這一筆公告。用「發生什麼事」和「為什麼被罰」分兩行，每段一兩句白話。資料不足就說明缺什麼。' }),
      });
      if (!response.ok) throw new Error(response.status === 404 ? '這筆紀錄有變動，請重新整理。' : '服務暫時無法連線，請再試一次。');
      const data: Analysis = await response.json();
      if (data.status !== 'success' || !data.answer?.text) throw new Error(data.warning || '這次未取得 AI 解釋，可以先查看公告原文。');
      setAnswer(data.answer.text.replace(/【紀錄1】/g, '').trim());
    } catch (err) {
      if (!controller.signal.aborted) setFailure(err instanceof Error ? err.message : '暫時無法解釋這筆公告。');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <View style={styles.addrCard}>
      <Text style={styles.meta}>{item.date || '日期未提供'}・罰鍰{item.fine == null || item.fine === '' ? '未提供' : ` ${Number(item.fine).toLocaleString()} 元`}</Text>
      <Text style={styles.caseTitle}>{item.content || item.law || '公告未載明內容'}</Text>
      <Text style={styles.meta}>{item.law || '法條未提供'}</Text>
      <Pressable accessibilityRole="button" disabled={busy || !!answer} onPress={() => void explain()} style={styles.button}><Text style={styles.buttonText}>{busy ? '正在讀這筆公告…' : answer ? '這筆公告的白話解釋' : '看懂這一筆'}</Text></Pressable>
      {!!answer && <Text accessibilityLiveRegion="polite" style={styles.body}>{answer}</Text>}
      {!!failure && <Text accessibilityRole="alert" style={styles.body}>{failure}</Text>}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}><Text style={styles.characterLink}>{expanded ? '收合公告原文' : '查看公告原文'}</Text></Pressable>
      {expanded && <View style={styles.field}>
        <Text style={styles.body}>公告列名：{item.employer || '未提供'}（雇主身分待核對）</Text>
        <Text style={styles.body}>處分字號：{item.number || '未提供'}　主管機關：{item.authority || '未提供'}</Text>
        {item.article_notes?.map(note => <View key={note.url} style={styles.field}><Text style={styles.body}>{note.summary}</Text><Pressable accessibilityRole="link" onPress={() => void Linking.openURL(note.url)}><Text style={styles.characterLink}>查閱{note.title}原文</Text></Pressable></View>)}
      </View>}
    </View>
  );
}

function CaseList({ company, cases }: { company: string; cases: PenaltyCase[] }) {
  const [limit, setLimit] = useState(3);
  return <View style={styles.results}>
    <SectionTitle en='PENALTY RECORDS' zh='裁罰公告' />
    {cases.slice(0, limit).map((item, index) => <CaseCard key={item.id + ':' + index} company={company} item={item} />)}
    {limit < cases.length && <Pressable accessibilityRole="button" onPress={() => setLimit(limit + 5)}><Text style={styles.characterLink}>查看其他裁罰（還有 {cases.length - limit} 筆）</Text></Pressable>}
    <Text style={styles.meta}>來源：七張公開勞動裁罰資料表，單次最多 50 筆。資料更新日期未提供。</Text>
  </View>;
}

export default function SearchScreen({ initialCompany = '', embedded = false }: { initialCompany?: string; embedded?: boolean }) {
  const { width: windowWidth } = useWindowDimensions();
  // 電腦版：瀏覽器寬度 1024px 以上改用寬版、雙欄排版（彈出視窗裡的公司頁維持單欄）
  const wide = Platform.OS === 'web' && windowWidth >= 1024 && !embedded;
  // 網頁版「查公司裁罰」頁：地圖一直留在背景，查到的公司用彈出視窗顯示
  // 手機 App 也一樣：查詢頁地圖填滿畫面，查到的公司另開公司頁
  const mapFirst = !initialCompany && !embedded;
  // 手機 App 的公司頁：底部不放地圖，改放「點我看位置」
  const nativeCompanyPage = Platform.OS !== 'web' && !!initialCompany;
  // 打開某家公司：網頁版用彈出視窗，手機 App 換到公司頁
  const openCompanyDetail = (name: string) => {
    if (Platform.OS === 'web') setModalCompany(name);
    else router.push({ pathname: '/company', params: { name } });
  };
  // 手機 App：從公司頁按「點我看位置」回來時，請地圖定位這家公司
  const [mapFocus, setMapFocus] = useState<{ name: string; nonce: number } | null>(null);
  useFocusEffect(useCallback(() => {
    if (Platform.OS === 'web' || !mapFirst) return;
    const name = takePendingFocus();
    if (name) setMapFocus({ name, nonce: Date.now() });
  }, [mapFirst]));
  // 地圖（iframe）裡點「完整裁罰紀錄與 AI 分析」時，用彈出視窗顯示公司頁
  const [modalCompany, setModalCompany] = useState('');
  const closeModal = useCallback(() => setModalCompany(''), []);
  useEffect(() => {
    if (Platform.OS !== 'web' || embedded) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; name?: unknown } | null;
      if (data?.type === 'worksafe:open-company' && typeof data.name === 'string' && data.name.trim()) {
        setModalCompany(data.name.trim().slice(0, 66));
      }
      // 彈出視窗的「點我看位置」：關掉視窗，請地圖移到這家公司
      if (data?.type === 'worksafe:locate-company' && typeof data.name === 'string' && data.name.trim()) {
        setModalCompany('');
        // 定位後收起搜尋結果框，避免擋住地圖
        activeRequest.current?.abort(); setKeyword(''); setCandidates([]); setError(''); setLoading(false);
        const frame = document.getElementById('worksafe-map-frame') as HTMLIFrameElement | null;
        frame?.contentWindow?.postMessage({ type: 'worksafe:focus-company', name: data.name.trim().slice(0, 66), investigator: getInvestigator() }, window.location.origin);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [embedded]);
  const [input, setInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [candidates, setCandidates] = useState<string[]>([]);
  const [company, setCompany] = useState(initialCompany);
  const [focusAddr, setFocusAddr] = useState('');
  const [mapNonce, setMapNonce] = useState(0);
  const [advicePrompt, setAdvicePrompt] = useState(defaultAdvicePrompt);
  const [submittedReply, setSubmittedReply] = useState<SubmittedReply>();
  const [analysis, setAnalysis] = useState<Analysis>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(() => Boolean(initialCompany && canLoadMap));
  const [showRiskMethod, setShowRiskMethod] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => activeRequest.current?.abort(), []);
  useEffect(() => {
    if (!initialCompany || !canLoadMap) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    fetch(aiEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_name: initialCompany, generate_ai: false }), signal: controller.signal })
      .then(async r => { if (!r.ok) throw new Error('無法載入公司資料，請稍後再試。'); const d: Analysis = await r.json(); if (!controller.signal.aborted) { setAnalysis(d); setFocusAddr(extractAddress(d, initialCompany)); setError(''); } })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '無法載入公司資料，請稍後再試。'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [initialCompany]);
  const submit = async () => {
    const name = input.trim(); if (!name || !canLoadMap) return;
    setSubmittedReply(undefined);
    activeRequest.current?.abort(); const controller = new AbortController(); activeRequest.current = controller;
    setKeyword(name); setCandidates([]); setCompany(''); setFocusAddr(''); setAnalysis(undefined); setError(''); setLoading(true);
    try {
      const res = await fetch(aiEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_name: name, generate_ai: false }), signal: controller.signal });
      if (!res.ok) throw new Error('無法載入公司資料，請稍後再試。');
      const d: Analysis = await res.json();
      if (!controller.signal.aborted) {
        const found = extractCandidates(d, name);
        setCandidates(found); setError('');
        // 網頁版查詢頁：只找到一家就直接打開彈出視窗
        if (mapFirst && found.length === 1) openCompanyDetail(found[0]);
      }
    } catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '無法載入公司資料，請稍後再試。'); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  };
  const selectCompany = async (selectedName: string) => {
    if (!selectedName) return;
    setSubmittedReply(undefined);
    activeRequest.current?.abort(); const controller = new AbortController(); activeRequest.current = controller;
    setCompany(selectedName); setFocusAddr(''); setMapNonce(0); setAnalysis(undefined); setError(''); setLoading(true);
    try {
      const res = await fetch(aiEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_name: selectedName, generate_ai: false }), signal: controller.signal });
      if (!res.ok) throw new Error('無法載入公司資料，請稍後再試。');
      const d: Analysis = await res.json();
      if (!controller.signal.aborted) { setAnalysis(d); const fallbackAddr = extractAddress(d, selectedName); setFocusAddr(fallbackAddr); void fetchCompanyAddress(selectedName).then(apiAddr => { if (!controller.signal.aborted && apiAddr) setFocusAddr(apiAddr); }).catch(() => {}); setError(''); }
    } catch (err) { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '無法載入公司資料，請稍後再試。'); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  };
  const jumpToAddress = (addr: string) => {
    const clean = addr.trim();
    if (!clean) return;
    setFocusAddr(clean);
    setMapNonce(n => n + 1);
  };
  const analyze = async () => {
    if (loading || !company) return;
    const question = advicePrompt.trim() || defaultAdvicePrompt;
    const submitted = { company, question };
    setSubmittedReply(submitted);
    activeRequest.current?.abort(); const controller = new AbortController(); activeRequest.current = controller;
    setLoading(true); setError('');
    try {
      const res = await fetch(aiEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company_name: company, advice_prompt: question }), signal: controller.signal });
      if (!res.ok) throw new Error('AI 查詢目前無法使用，請稍後再試。');
      const d: Analysis = await res.json();
      if (!controller.signal.aborted) {
        setSubmittedReply({
          ...submitted,
          answer: d.status === 'success' ? d.answer?.text || d.analysis.penalty_explanation : d.warning || d.analysis.summary,
          sources: d.answer?.sources,
        });
        setAnalysis(d);
        if (!focusAddr) setFocusAddr(extractAddress(d, company));
        setError('');
      }
    } catch (err) { if (!controller.signal.aborted) setError(err instanceof Error && err.message ? err.message : 'AI 查詢失敗'); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  };
  const activeAddress = focusAddr || extractAddress(analysis, company);
  const mapQuery = [company, mapNonce > 0 && activeAddress ? activeAddress : '', mapNonce > 0 ? String(mapNonce) : ''].filter(Boolean).join('|');
  const mapUrl = canLoadMap ? (base + '/map?embed=1&app=1' + (company ? '&q=' + encodeURIComponent(company) : '') + (mapNonce > 0 && activeAddress ? '&addr=' + encodeURIComponent(activeAddress) + '&t=' + mapNonce : '') + (mapQuery ? '&tag=' + encodeURIComponent(mapQuery) : '')) : '';
  const mapMissing = <Text style={styles.body}>請在 App 專案的 .env 設定 EXPO_PUBLIC_WORKSAFE_URL，再重新啟動 Expo。設定方式見 README。</Text>;
  const mapView = canLoadMap ? <CompanyMap url={mapUrl} /> : mapMissing;
  const sideMapView = canLoadMap ? <CompanyMap url={mapUrl} height='calc(100dvh - 170px)' /> : mapMissing;
  const risk = analysis?.risk;
  const reply = submittedReply?.company === company ? submittedReply : undefined;
  const badge = riskBadge[riskKey(risk?.level)];
  const fill = riskFill[riskKey(risk?.level)];
  const advice = analysis?.analysis.job_seeker_advice;
  const summaryCard = (
    <View style={styles.summaryCard}>
      <Text style={styles.eyebrow}>RISK INDEX 避雷指數</Text>
      {risk ? (
        <>
          <View style={styles.scoreRow}>
            <Text style={styles.score}>{Math.round(risk.score)}</Text>
            <Text style={styles.scoreTotal}>／100</Text>
            <View style={[styles.level, badge.box]}><Text style={[styles.levelText, badge.text]}>{risk.level}風險</Text></View>
          </View>
          <View style={styles.scoreTrack}><View style={{ width: `${risk.score}%`, backgroundColor: fill, height: '100%' }} /></View>
        </>
      ) : (
        <Text style={styles.body}>{analysis ? '完整名稱沒有相符的案件，無法計分。' : error ? '暫時無法載入分數。' : '正在載入分數…'}</Text>
      )}
      {!!analysis && <Text style={styles.body}>查到 {analysis.record_count} 筆候選裁罰紀錄{risk ? `，計分案件 ${risk.case_count} 筆` : ''}</Text>}
      <Pressable accessibilityRole='button' accessibilityState={{ expanded: showRiskMethod }} onPress={() => setShowRiskMethod(v => !v)} style={styles.methodButton}><Text style={styles.characterLink}>{showRiskMethod ? '收合計算方式 ▲' : '分數怎麼算？ ▼'}</Text></Pressable>
      {showRiskMethod && (
        <View style={styles.field}>
          <Text style={styles.body}>依名稱完整比對的案件計算（團隊暫定分級）：各案件的類型分 × 時間權重加總，再加上 5 × 案件數²，最高 100 分。</Text>
          <Text style={styles.label}>類型分數</Text><Text style={styles.body}>勞基法、就業服務、就業促進各 10 分。性別平等、職災保險各 15 分。職業安全衛生 20 分。</Text>
          <Text style={styles.label}>時間權重</Text><Text style={styles.body}>處分後 0–365 天 ×1、366–1,095 天 ×0.7、其他或日期不詳 ×0.4。</Text>
          <Text style={styles.label}>去重</Text><Text style={styles.body}>依處分字號去重。缺少字號時，依類型、日期、法條及內容比對。同一案件取最高的加權分。</Text>
          <Text style={styles.label}>分級門檻</Text><Text style={styles.body}>低：未滿 30 分。中：30 至未滿 60 分。高：60 分以上。</Text>
        </View>
      )}
    </View>
  );
  const questionPanel = (
    <View style={styles.report}>
      <SectionTitle en='ASK AI' zh='用 AI 看懂裁罰' />
      <Text style={styles.body}>可以問公告寫了什麼、哪條規定與這件事有關，或公告有沒有寫罰鍰金額。</Text>
      <TextInput
        accessibilityLabel='輸入你想詢問的內容'
        multiline
        maxLength={500}
        placeholderTextColor={C.line} placeholder='例如：公告有寫罰了多少錢嗎？'
        onChangeText={setAdvicePrompt}
        style={styles.promptInput}
        value={advicePrompt}
      />
      <Pressable accessibilityRole='button' onPress={() => setAdvicePrompt(defaultAdvicePrompt)}><Text style={styles.characterLink}>問「為什麼被罰？」</Text></Pressable>
      <Pressable accessibilityRole='button' disabled={loading} onPress={() => void analyze()} style={[styles.button, loading && styles.disabled]}><Text style={styles.buttonText}>{loading ? (reply ? 'AI 回答中…' : '正在讀取裁罰紀錄…') : '送出提問'}</Text></Pressable>
      {reply && (
        <View style={styles.reply} accessibilityLiveRegion='polite'>
          <Text style={styles.replyLabel}>你的問題</Text>
          <Text style={styles.replyBody}>{reply.question}</Text>
          <Text style={styles.replyLabel}>AI 回答</Text>
          <Text style={styles.replyBody}>{loading ? '正在回答…' : reply.answer || error || '暫無回答。'}</Text>
          {!!reply.sources?.length && (
            <View style={styles.field}>
              <Text style={styles.replyLabel}>引用的候選裁罰紀錄</Text>
              {reply.sources.map(source => (
                <View key={source.reference} style={styles.field}>
                  <Text style={styles.replyLabel}>紀錄 {source.reference} · {[source.date, source.number].filter(Boolean).join(' · ') || '處分日期及字號未提供'}</Text>
                  {!!source.law && <Text style={styles.replyBody}>{source.law}</Text>}
                  {!!source.content && <Text style={styles.replyBody}>{source.content}</Text>}
                  {source.article_notes?.map(note => (
                    <Pressable key={note.url} accessibilityRole='link' onPress={() => void Linking.openURL(note.url)}>
                      <Text style={styles.replyLink}>查閱{note.title}原文</Text>
                    </Pressable>
                  ))}
                </View>
              ))}
            </View>
          )}
        </View>
      )}
    </View>
  );
  const resultsBlock = (
        <View style={styles.results}>
          <Text accessibilityRole="header" style={styles.heading}>{company}</Text>
          {!!error && <Text accessibilityRole="alert" style={styles.body}>{error}</Text>}
          {summaryCard}
          {!!analysis?.warning && <Text accessibilityRole="alert" style={styles.body}>{analysis.warning}</Text>}
          {!!advice && !!analysis?.record_count && (
            <View style={styles.report}>
              <SectionTitle en='INTERVIEW CHECKLIST' zh='面試前可以確認' />
              {advice.split(/(?=候選紀錄涉及)/).map((line) => <Text key={line} style={styles.body}>• {line.replace(/^候選紀錄涉及/, '').trim()}</Text>)}
            </View>
          )}
          {!analysis && loading && <Text style={styles.body}>正在查詢公告…</Text>}
          {analysis?.status === 'no_records' && <Text style={styles.body}>{analysis.analysis.summary}</Text>}
          {!!analysis?.penalty_cases?.length && <CaseList key={company} company={company} cases={analysis.penalty_cases} />}
          {!embedded && questionPanel}
        </View>
  );
  const addressCard = (
          <View style={styles.addrCard}>
            <Text style={styles.label}>候選登記地址（實際違規地點待核對）</Text>
            {activeAddress ? (
              embedded || nativeCompanyPage ? <Text style={styles.body}>{activeAddress}</Text> : (
              <View style={styles.addrRow}>
                <Pressable accessibilityRole='button' onPress={() => jumpToAddress(activeAddress)} style={styles.addrPress}>
                  <Text style={styles.addrText}>{activeAddress}</Text>
                </Pressable>
                <Pressable accessibilityRole='button' onPress={() => jumpToAddress(activeAddress)} style={styles.addrBtn}>
                  <Text style={styles.addrBtnText}>定位到地圖</Text>
                </Pressable>
              </View>)
            ) : (
              <Text style={styles.body}>{loading ? '正在查詢公司地址…' : '目前沒有可顯示的候選登記地址。'}</Text>
            )}
          </View>
  );
  const modal = <CompanyModal name={modalCompany} onClose={closeModal} />;
  const searchControls = (
    <View style={[styles.searchRow, styles.searchRowGrow]}>
      <TextInput accessibilityLabel='公司名稱' onChangeText={setInput} onSubmitEditing={() => void submit()} placeholderTextColor={C.line} placeholder='輸入公司名稱，例如：全家便利商店股份有限公司' returnKeyType='search' style={styles.input} value={input} />
      <Pressable accessibilityRole='button' disabled={!input.trim() || !canLoadMap} onPress={() => void submit()} style={[styles.button, (!input.trim() || !canLoadMap) && styles.disabled]}><Text style={styles.buttonText}>查詢公司</Text></Pressable>
    </View>
  );
  // 彈出視窗裡的「點我看位置」：通知外層關掉視窗、把地圖移到這家公司
  const canLocate = nativeCompanyPage || (embedded && Platform.OS === 'web' && typeof window !== 'undefined' && window.parent !== window);
  const locateCompany = () => {
    if (Platform.OS === 'web') {
      window.parent.postMessage({ type: 'worksafe:locate-company', name: company }, window.location.origin);
      return;
    }
    // 手機 App：回到地圖頁並定位這家公司
    setPendingFocus(company);
    if (router.canGoBack()) router.back();
    else router.replace('/search');
  };
  const locateCard = canLocate ? (
    <Pressable
      accessibilityRole='button'
      onPress={locateCompany}
      style={({ hovered }: any) => [styles.locateCard, hovered && styles.locateCardHover]}
    >
      <View style={styles.locatePin}><View style={styles.locatePinDot} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.locateEyebrow}>MAP</Text>
        <Text style={styles.locateTitle}>點我看位置</Text>
        <Text style={styles.locateSub}>{Platform.OS === 'web' ? '關閉這個視窗，在地圖上標出這家公司的登記地址' : '回到地圖，標出這家公司的登記地址'}</Text>
      </View>
    </Pressable>
  ) : null;
  // 彈出視窗裡的公司頁：不顯示標題列、返回連結和地圖；視窗夠寬時分成左右兩欄
  const embeddedTwoCol = Platform.OS === 'web' && windowWidth >= 760;
  if (embedded) {
    return (
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={[styles.container, styles.containerEmbedded, embeddedTwoCol && styles.containerEmbeddedWide]} keyboardShouldPersistTaps='handled'>
          {embeddedTwoCol ? (
            // 左欄：避雷指數、面試前可以確認、裁罰公告；右欄：用 AI 看懂裁罰（捲動時固定）
            <View style={styles.wideRow}>
              <View style={styles.embedMain}>{resultsBlock}{addressCard}</View>
              <View style={styles.embedSide}>{questionPanel}{locateCard}</View>
            </View>
          ) : (
            <>
              {resultsBlock}
              {locateCard}
              {questionPanel}
              {addressCard}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  }
  // 「查公司裁罰」頁：上方一列搜尋，下方地圖填滿整個畫面
  if (mapFirst || (!initialCompany && !company && !keyword)) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={[styles.topBar, !wide && styles.topBarNarrow]}>
          <Link href='/' style={styles.topBrand}>Work Safe <Text style={styles.brandSub}>雇主雷達</Text></Link>
          {wide && searchControls}
          {wide && <InvestigatorRunner width={240} />}
          <Link href='/character' style={styles.characterLink}>選擇調查員</Link>
          {/* 手機等窄螢幕：搜尋列換到第二行，佔滿整列 */}
          {!wide && <View style={styles.searchRowFull}>{searchControls}</View>}
        </View>
        <View style={styles.fullMap}>
          {canLoadMap ? <CompanyMap url={mapUrl} height='100%' fill focus={mapFocus} /> : mapMissing}
          {mapFirst && !!keyword && (
            // 搜尋結果浮在地圖上方，點選公司後用彈出視窗打開
            <View style={styles.resultsLayer} pointerEvents='box-none'>
              <View style={styles.resultsCard}>
                <View style={styles.resultsHead}>
                  <Text style={styles.label}>「{keyword}」搜尋結果</Text>
                  <Pressable accessibilityRole='button' accessibilityLabel='關閉搜尋結果' onPress={() => { activeRequest.current?.abort(); setKeyword(''); setCandidates([]); setError(''); setLoading(false); }}>
                    <Text style={styles.characterLink}>關閉</Text>
                  </Pressable>
                </View>
                {loading ? <ActivityIndicator color={C.ink} accessibilityLabel='正在搜尋公司名單' />
                  : error ? <Text accessibilityRole='alert' style={styles.body}>{error}</Text>
                  : candidates.length > 0 ? (
                    <ScrollView style={styles.resultsList} contentContainerStyle={{ gap: 8 }}>
                      {!candidates.some((c) => c.includes(keyword)) && <Text style={styles.meta}>裁罰公告使用公司登記名稱，可能與店名不同。</Text>}
                      {candidates.map(item => (
                        <Pressable key={item} accessibilityRole='button' onPress={() => openCompanyDetail(item)} style={styles.candidateItem}>
                          <Text style={styles.candidateText}>{item}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  ) : <Text style={styles.body}>查無紀錄。公告使用公司登記名稱而非店名，可查看發票或收據上的公司名稱再試一次。</Text>}
              </View>
            </View>
          )}
        </View>
        {modal}
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={[styles.container, wide && styles.containerWide]} keyboardShouldPersistTaps='handled'>
        <View style={styles.header}><Text style={styles.brand}>Work Safe <Text style={styles.brandSub}>雇主雷達</Text></Text><Link href='/character' style={styles.characterLink}>選擇調查員</Link></View>
        {!initialCompany && (
          <View style={styles.searchRow}>
            <TextInput accessibilityLabel='公司名稱' onChangeText={setInput} onSubmitEditing={() => void submit()} placeholderTextColor={C.line} placeholder='輸入公司名稱，例如：全家便利商店股份有限公司' returnKeyType='search' style={styles.input} value={input} />
            <Pressable accessibilityRole='button' disabled={!input.trim() || !canLoadMap} onPress={() => void submit()} style={[styles.button, (!input.trim() || !canLoadMap) && styles.disabled]}><Text style={styles.buttonText}>查詢公司</Text></Pressable>
            {(!!keyword || !!company || candidates.length > 0) && (<Pressable accessibilityRole='button' onPress={() => { activeRequest.current?.abort(); setInput(''); setKeyword(''); setCandidates([]); setCompany(''); setFocusAddr(''); setMapNonce(0); setAnalysis(undefined); setError(''); setLoading(false); }} style={styles.reset}><Text style={styles.characterLink}>清除</Text></Pressable>)}
          </View>
        )}
        {!!initialCompany && <Link href='/search' style={styles.characterLink}>← 返回查詢地圖</Link>}
        {wide && !!company ? (
          <View style={styles.wideRow}>
            <View style={styles.wideMain}>{resultsBlock}</View>
            <View style={styles.wideSide}>{addressCard}{sideMapView}</View>
          </View>
        ) : (
          <>
            {!!company && resultsBlock}
            {!keyword && !company && <Text style={styles.meta}>不用輸入名稱也可以：拖曳、放大地圖，或按地圖上的「定位我附近」，就能看到附近有裁罰紀錄的公司。</Text>}
            {nativeCompanyPage ? locateCard : (!keyword || !!company) && mapView}
            {!!company && addressCard}
          </>
        )}
        {loading && !company && <ActivityIndicator color={C.ink} accessibilityLabel='正在搜尋公司名單' />}
        {!!error && !company && <Text accessibilityRole='alert' style={styles.body}>{error}</Text>}
        {!initialCompany && !!keyword && !company && !loading && !error && (
          <View style={styles.candidateBox}>
            <Text style={styles.label}>「{keyword}」搜尋結果（請選擇公司）</Text>
            {candidates.length > 0 && !candidates.some((c) => c.includes(keyword)) && <Text style={styles.meta}>裁罰公告使用公司登記名稱，可能與店名不同。</Text>}
            {candidates.length > 0 ? candidates.map(item => (<Pressable key={item} accessibilityRole='button' onPress={() => void selectCompany(item)} style={styles.candidateItem}><Text style={styles.candidateText}>{item}</Text></Pressable>)) : <Text style={styles.body}>查無紀錄。公告使用公司登記名稱而非店名，可查看發票或收據上的公司名稱再試一次。</Text>}
          </View>
        )}
      </ScrollView>
      {modal}
    </SafeAreaView>
  );
}
// 海報風格：米白底、靛藍粗外框、大圓角、膠囊按鈕，全部只用海報的四個色號
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.paper },
  container: { padding: 16, gap: 14, maxWidth: 760, width: '100%', alignSelf: 'center' },
  containerEmbedded: { maxWidth: 900, paddingTop: 56 },
  containerEmbeddedWide: { maxWidth: 1400, paddingHorizontal: 28 },
  embedMain: { flex: 3, minWidth: 0, gap: 14 },
  embedSide: { flex: 2, minWidth: 0, gap: 16, position: 'sticky' as any, top: 16 },
  locateCard: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 18, borderRadius: 24, borderWidth: 3, borderColor: C.ink, backgroundColor: C.ink, boxShadow: `6px 6px 0 ${C.dot}` } as any,
  locateCardHover: { backgroundColor: C.inkDark },
  // 用方塊畫一個定位圖釘（不用 emoji）
  locatePin: { width: 44, height: 44, borderRadius: 22, borderBottomRightRadius: 4, transform: [{ rotate: '45deg' }], backgroundColor: C.paper, alignItems: 'center', justifyContent: 'center' },
  locatePinDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: C.ink },
  locateEyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 1, color: C.dot, fontFamily: F.mono },
  locateTitle: { fontSize: 22, fontWeight: '900', color: C.paper, fontFamily: F.round },
  locateSub: { fontSize: 13, color: C.paper, lineHeight: 20, fontFamily: F.body },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 18, paddingVertical: 10, borderBottomWidth: 3, borderBottomColor: C.ink, backgroundColor: C.paper },
  topBrand: { fontSize: 24, color: C.ink, fontFamily: F.display },
  searchRowGrow: { flex: 1, maxWidth: 680 },
  topBarNarrow: { flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10, paddingVertical: 10 },
  searchRowFull: { flexBasis: '100%', flexDirection: 'row' },
  fullMap: { flex: 1, minHeight: 0, position: 'relative' },
  resultsLayer: { position: 'absolute', top: 72, left: 0, right: 0, alignItems: 'center', paddingHorizontal: 16 },
  resultsCard: { width: '100%', maxWidth: 560, padding: 16, gap: 10, borderRadius: 20, borderWidth: 3, borderColor: C.ink, backgroundColor: C.paper, boxShadow: `6px 6px 0 ${C.dot}` } as any,
  resultsHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  resultsList: { maxHeight: 360 },
  containerWide: { maxWidth: 1440, paddingHorizontal: 32, paddingVertical: 24, gap: 18 },
  wideRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 24 },
  wideMain: { flex: 5, minWidth: 0, maxWidth: 760 },
  // 右欄地圖捲動時固定在畫面上（網頁的 position: sticky）
  wideSide: { flex: 6, minWidth: 0, gap: 12, position: 'sticky' as any, top: 16 },
  sectionTitle: { gap: 2 },
  eyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 1, color: C.ink, fontFamily: F.mono },
  summaryCard: { padding: 18, borderRadius: 24, borderWidth: 3, borderColor: C.ink, backgroundColor: C.paper, gap: 10 },
  meta: { fontSize: 13, color: C.ink, lineHeight: 20, fontFamily: F.body },
  caseTitle: { fontSize: 17, fontWeight: '900', color: C.ink, lineHeight: 26, fontFamily: F.body },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: 10 },
  brand: { fontSize: 26, color: C.ink, fontFamily: F.display },
  brandSub: { fontSize: 15, fontWeight: '900', color: C.ink, fontFamily: F.round },
  characterLink: { color: C.ink, fontWeight: '700', fontSize: 14, textDecorationLine: 'underline', fontFamily: F.body },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, borderWidth: 2, borderColor: C.ink, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10, fontSize: 15, color: C.ink, backgroundColor: C.paper, fontFamily: F.body },
  reset: { paddingHorizontal: 6, paddingVertical: 8 },
  addrCard: { padding: 16, borderRadius: 20, borderWidth: 3, borderColor: C.ink, backgroundColor: C.paper, gap: 8 },
  addrRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  addrPress: { flex: 1 },
  addrText: { fontSize: 14, fontWeight: '700', color: C.ink, textDecorationLine: 'underline', fontFamily: F.body },
  addrBtn: { backgroundColor: C.ink, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999 },
  addrBtnText: { color: C.paper, fontWeight: '900', fontSize: 13, fontFamily: F.body },
  candidateBox: { padding: 16, borderRadius: 20, borderWidth: 3, borderColor: C.ink, backgroundColor: C.paper, gap: 8 },
  candidateItem: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 999, backgroundColor: C.paper, borderWidth: 2, borderColor: C.ink },
  candidateText: { fontSize: 15, fontWeight: '700', color: C.ink, fontFamily: F.body },
  results: { gap: 14 },
  reply: { padding: 16, gap: 6, backgroundColor: C.ink, borderRadius: 18 },
  heading: { fontSize: 22, fontWeight: '900', color: C.ink, fontFamily: F.round },
  body: { fontSize: 16, color: C.ink, lineHeight: 26, fontFamily: F.body },
  scoreRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  score: { fontSize: 56, fontWeight: '700', color: R.deep, lineHeight: 60, fontFamily: F.mono },
  scoreTotal: { fontSize: 18, fontWeight: '700', color: C.ink, fontFamily: F.mono },
  level: { paddingHorizontal: 14, paddingVertical: 4, borderRadius: 999, borderWidth: 2 },
  levelText: { fontWeight: '900', fontSize: 14, fontFamily: F.body },
  scoreTrack: { height: 14, borderRadius: 999, borderWidth: 2, borderColor: R.deep, backgroundColor: C.paper, overflow: 'hidden' },
  methodButton: { alignSelf: 'flex-start', paddingVertical: 4 },
  field: { gap: 4 },
  label: { fontSize: 14, fontWeight: '900', color: C.ink, fontFamily: F.body },
  promptInput: { borderWidth: 2, borderColor: C.ink, borderRadius: 16, padding: 12, fontSize: 14, minHeight: 72, color: C.ink, backgroundColor: C.paper, textAlignVertical: 'top', fontFamily: F.body },
  button: { alignSelf: 'flex-start', backgroundColor: C.ink, paddingHorizontal: 22, paddingVertical: 11, borderRadius: 999 },
  disabled: { opacity: 0.45 },
  buttonText: { color: C.paper, fontWeight: '900', fontSize: 15, fontFamily: F.body },
  report: { padding: 18, borderRadius: 24, borderWidth: 3, borderColor: C.ink, backgroundColor: C.paper, gap: 10 },
  // AI 回答區是實心靛藍卡片，裡面的字改成米白
  replyLabel: { fontSize: 14, fontWeight: '900', color: C.paper, fontFamily: F.body },
  replyBody: { fontSize: 16, color: C.paper, lineHeight: 26, fontFamily: F.body },
  replyLink: { color: C.paper, fontWeight: '700', fontSize: 14, textDecorationLine: 'underline', fontFamily: F.body },
});
