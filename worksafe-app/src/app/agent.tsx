import { Link } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { C, F, R, riskBadge, riskKey } from '../../constants/theme';

const base = Platform.OS === 'web' ? '' : (process.env.EXPO_PUBLIC_WORKSAFE_URL ?? '').replace(/\/$/, '');
const agentEndpoint = base + '/api/agent/stream';

const examples = [
  '我下週要去全家便利商店股份有限公司面試，幫我做一份勞動狀況查核',
  '全家便利商店股份有限公司被罰的法條是什麼意思？面試時我該怎麼問？',
  '比較我在考慮的兩家公司，哪家勞動紀錄比較好？（請在句子裡寫出兩家完整公司名稱）',
];

type Step = { step: number; tool: string; label: string; args: Record<string, unknown>; summary: string };
type Source = {
  reference: number;
  employer?: string;
  date?: string;
  number?: string;
  law?: string;
  content?: string;
  fine?: number | string | null;
  article_notes?: { title: string; summary: string; url: string }[];
};
type AgentResult = { status: string; mode: 'llm' | 'rule'; goal: string; steps: Step[]; answer: string; sources: Source[]; warning: string | null; risk?: { score: number; level: string; case_count: number } | null; record_count?: number | null };

type Section = { title: string; lines: string[] };

// 把報告依【小標題】分段，並拿掉內文的引用標記與 Markdown 符號
function parseReport(text: string): Section[] {
  const sections: Section[] = [];
  for (const raw of text.split('\n')) {
    let line = raw.trim().replace(/\*\*|^#+\s*/g, '');
    if (!line) continue;
    const heading = line.match(/^【((?!紀錄\d)[^】]+)】(.*)$/);
    if (heading) {
      sections.push({ title: heading[1], lines: [] });
      line = heading[2].trim();
    }
    line = line.replace(/[（(]?(?:【紀錄\d+】[、，]?)+[）)]?/g, '').trim();
    // 畫面底部已有固定聲明，略過報告內重複的聲明
    if (!line || /僅供參考|不構成法律意見/.test(line)) continue;
    if (!sections.length) sections.push({ title: '結論', lines: [] });
    sections[sections.length - 1].lines.push(line);
  }
  return sections;
}

// 報告各段的英文小標（海報風格，不用 emoji）
const eyebrows: Record<string, string> = { 查到的紀錄: 'RECORDS', 避雷指數: 'RISK INDEX', 面試可以確認的事: 'INTERVIEW CHECKLIST', 'ESG 社會面觀察': 'ESG' };

function Lines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line, i) => {
        const bullet = /^[-•・]\s*/.test(line);
        return bullet ? (
          <View key={i} style={styles.bulletRow}>
            <Text style={styles.bulletDot}>•</Text>
            <Text style={[styles.body, styles.flex]}>{line.replace(/^[-•・]\s*/, '')}</Text>
          </View>
        ) : (
          <Text key={i} style={styles.body}>{line}</Text>
        );
      })}
    </>
  );
}

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.rowBetween}>
        <Text style={[styles.heading, styles.flex]}>{title}</Text>
        <Text style={styles.toggle}>{open ? '收起 ▲' : '展開 ▼'}</Text>
      </Pressable>
      {open && children}
    </View>
  );
}

export default function AgentScreen() {
  const { width: windowWidth } = useWindowDimensions();
  // 電腦版：瀏覽器寬度 1024px 以上改成左邊輸入、右邊報告
  const wide = Platform.OS === 'web' && windowWidth >= 1024;
  const [goal, setGoal] = useState(examples[0]);
  const [company, setCompany] = useState('');
  const [result, setResult] = useState<AgentResult | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [liveSteps, setLiveSteps] = useState<Step[]>([]);
  const [current, setCurrent] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function run() {
    if (!goal.trim() || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    setResult(null);
    setLiveSteps([]);
    setCurrent('');
    try {
      const res = await fetch(agentEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: goal.trim(), company_name: company.trim() || null }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(res.status === 429 ? '使用次數過多，請一分鐘後再試。' : res.status === 422 ? '目標太長或格式有誤。' : 'Agent 服務暫時無法連線，請確認 AI 後端已啟動。');
      let finished = false;
      const handle = (line: string) => {
        if (!line.trim()) return;
        const event = JSON.parse(line);
        if (event.type === 'start') setCurrent(event.label);
        else if (event.type === 'step') { setCurrent(''); setLiveSteps((prev) => [...prev, event.step]); }
        else if (event.type === 'reset') setLiveSteps([]);
        else if (event.type === 'error') throw new Error(event.message);
        else if (event.type === 'result') { finished = true; setResult(event.result); }
      };
      const reader = res.body?.getReader?.();
      if (reader) {
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          lines.forEach(handle);
          if (done) break;
        }
        handle(buffer);
      } else {
        // 部分手機環境不支援串流，改為收到完整回應後一次處理
        (await res.text()).split('\n').forEach(handle);
      }
      if (!finished) throw new Error('連線中斷，沒有收到完整報告。');
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Agent 執行失敗。');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const formCard = (
        <View style={styles.card}>
          <Text style={styles.label}>你的目標</Text>
          <TextInput
            value={goal}
            onChangeText={setGoal}
            multiline
            maxLength={500}
            style={styles.goalInput}
            placeholderTextColor={C.line} placeholder="例如：幫我查○○股份有限公司的勞動狀況，面試要注意什麼？"
          />
          <View style={styles.chips}>
            {examples.map((e) => (
              <Pressable key={e} onPress={() => setGoal(e)} style={styles.chip}>
                <Text style={styles.chipText} numberOfLines={1}>{e}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.label}>公司名稱（選填）</Text>
          <TextInput value={company} onChangeText={setCompany} maxLength={66} style={styles.input} placeholderTextColor={C.line} placeholder="目標中已寫公司名稱可留空" />
          <Pressable onPress={run} disabled={loading || !goal.trim()} style={[styles.button, (loading || !goal.trim()) && styles.disabled]}>
            <Text style={styles.buttonText}>{loading ? 'Agent 執行中…' : '交給 Agent'}</Text>
          </Pressable>
        </View>
  );
  const output = (
    <>
        {loading && (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={C.ink} />
            <Text style={styles.body}>{current ? `正在${current}…` : liveSteps.length ? 'Agent 正在思考下一步…' : 'Agent 正在規劃步驟…'}</Text>
          </View>
        )}
        {loading && liveSteps.length > 0 && (
          <View style={styles.card}>
            {liveSteps.map((s) => (
              <Text key={s.step} style={styles.body}>✓ {s.label}：{s.summary}</Text>
            ))}
          </View>
        )}
        {!!error && <Text style={styles.error}>{error}</Text>}

        {result && <Report result={result} />}
    </>
  );
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={[styles.container, wide && styles.containerWide]} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>AI AGENT</Text>
            <Text style={styles.brand}>雇主雷達 AI 查核</Text>
            <Text style={styles.sub}>說出你的目標，Agent 會自己決定要查什麼</Text>
          </View>
          <Link href="/" style={styles.back}>回首頁</Link>
        </View>

        {wide ? (
          <View style={styles.wideRow}>
            <View style={styles.wideForm}>{formCard}</View>
            <View style={styles.wideMain}>
              {output}
              {!loading && !result && !error && <View style={[styles.card, styles.placeholder]}><Text style={styles.meta}>輸入目標後按「交給 Agent」，查核報告會顯示在這裡。</Text></View>}
            </View>
          </View>
        ) : (
          <>
            {formCard}
            {output}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Report({ result }: { result: AgentResult }) {
  const sections = parseReport(result.answer);
  const summary = sections.find((x) => x.title === '結論');
  const { risk } = result;
  const badge = riskBadge[riskKey(risk?.level)];
  return (
    <>
      <View style={[styles.card, styles.summaryCard]}>
        <Text style={styles.eyebrow}>RISK INDEX 避雷指數</Text>
        {risk && (
          <View style={styles.scoreRow}>
            <Text style={styles.score}>{Math.round(risk.score)}</Text>
            <Text style={styles.scoreTotal}>／100</Text>
            <View style={[styles.badge, badge.box]}><Text style={[styles.badgeText, badge.text]}>{risk.level}風險</Text></View>
          </View>
        )}
        {result.record_count != null && <Text style={styles.sub}>查到 {result.record_count} 筆候選裁罰紀錄</Text>}
        {summary?.lines.map((line, i) => <Text key={i} style={styles.summaryText}>{line}</Text>)}
      </View>

      {sections.filter((x) => x !== summary && x.title !== '避雷指數').map((x, i) => (
        <View key={i} style={styles.card}>
          <View style={styles.sectionTitle}>
            {!!eyebrows[x.title] && <Text style={styles.eyebrow}>{eyebrows[x.title]}</Text>}
            <Text style={styles.heading}>{x.title}</Text>
          </View>
          <Lines lines={x.lines} />
        </View>
      ))}

      {result.sources.length > 0 && (
        <Fold title={`引用的公告（${result.sources.length}）`}>
          {result.sources.map((s) => (
            <View key={s.reference} style={styles.source}>
              <Text style={styles.stepTitle}>{s.date || '日期未提供'}・罰鍰{s.fine === null || s.fine === undefined || s.fine === '' ? '未提供' : ` ${Number(s.fine).toLocaleString()} 元`}</Text>
              <Text style={styles.body}>{s.content || s.law || '公告未載明內容'}</Text>
              <Text style={styles.meta}>{s.employer}　{s.number}</Text>
              {s.article_notes?.map((n) => (
                <Pressable key={n.title} accessibilityRole="link" onPress={() => Linking.openURL(n.url)}>
                  <Text style={styles.link}>查看{n.title} ›</Text>
                </Pressable>
              ))}
            </View>
          ))}
        </Fold>
      )}

      <Fold title={`Agent 做了 ${result.steps.length} 個步驟`}>
        <Text style={styles.meta}>{result.mode === 'llm' ? 'LLM 自主規劃' : '規則模式'}</Text>
        {result.steps.map((s) => (
          <View key={s.step} style={styles.step}>
            <Text style={styles.stepNo}>{s.step}</Text>
            <View style={styles.stepBody}>
              <Text style={styles.stepTitle}>{s.label}</Text>
              <Text style={styles.meta}>{s.summary}</Text>
            </View>
          </View>
        ))}
      </Fold>
      {!!result.warning && <Text style={styles.warning}>{result.warning}</Text>}
      <Text style={styles.meta}>依政府公開資料整理，公司名稱為比對結果；僅供參考，不構成法律意見。</Text>
    </>
  );
}

// 海報風格：米白底、靛藍粗外框、大圓角、膠囊按鈕，全部只用海報的四個色號
const styles = StyleSheet.create({
  flex: { flex: 1 },
  summaryCard: { borderWidth: 3 },
  summaryText: { fontSize: 18, lineHeight: 28, fontWeight: '900', color: C.ink, fontFamily: F.body },
  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  score: { fontSize: 56, fontWeight: '700', color: R.deep, lineHeight: 60, fontFamily: F.mono },
  scoreTotal: { fontSize: 18, fontWeight: '700', color: C.ink, marginRight: 6, fontFamily: F.mono },
  bulletRow: { flexDirection: 'row', gap: 8 },
  bulletDot: { fontSize: 16, lineHeight: 26, color: C.ink },
  toggle: { fontSize: 14, fontWeight: '700', color: C.ink, fontFamily: F.body },
  meta: { fontSize: 13, color: C.ink, lineHeight: 20, fontFamily: F.body },
  safe: { flex: 1, backgroundColor: C.paper },
  container: { padding: 16, gap: 14, maxWidth: 760, width: '100%', alignSelf: 'center' },
  containerWide: { maxWidth: 1280, paddingHorizontal: 32, paddingVertical: 24, gap: 18 },
  wideRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 24 },
  wideForm: { width: 400, flexShrink: 0, position: 'sticky' as any, top: 16 },
  wideMain: { flex: 1, minWidth: 0, gap: 14 },
  placeholder: { minHeight: 200, alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', borderColor: C.line },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderBottomWidth: 3, borderBottomColor: C.ink, paddingBottom: 10 },
  brand: { fontSize: 26, fontWeight: '900', color: C.ink, fontFamily: F.round },
  sub: { fontSize: 14, color: C.ink, marginTop: 2, fontFamily: F.body },
  back: { color: C.ink, fontWeight: '700', fontSize: 14, textDecorationLine: 'underline', fontFamily: F.body },
  sectionTitle: { gap: 2 },
  eyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 1, color: C.ink, fontFamily: F.mono },
  card: { padding: 18, borderRadius: 24, borderWidth: 2, borderColor: C.ink, backgroundColor: C.paper, gap: 10 },
  label: { fontSize: 14, fontWeight: '900', color: C.ink, fontFamily: F.body },
  goalInput: { borderWidth: 2, borderColor: C.ink, borderRadius: 16, padding: 12, fontSize: 15, minHeight: 88, color: C.ink, backgroundColor: C.paper, textAlignVertical: 'top', fontFamily: F.body },
  input: { borderWidth: 2, borderColor: C.ink, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10, fontSize: 15, color: C.ink, backgroundColor: C.paper, fontFamily: F.body },
  chips: { gap: 6 },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, borderWidth: 2, borderColor: C.ink, backgroundColor: C.dot, alignSelf: 'flex-start', maxWidth: '100%' },
  chipText: { color: C.ink, fontSize: 13, fontWeight: '700', fontFamily: F.body },
  button: { alignSelf: 'flex-start', backgroundColor: C.ink, paddingHorizontal: 22, paddingVertical: 11, borderRadius: 999 },
  disabled: { opacity: 0.45 },
  buttonText: { color: C.paper, fontWeight: '900', fontSize: 15, fontFamily: F.body },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  error: { color: C.ink, fontSize: 14, fontWeight: '900', fontFamily: F.body },
  warning: { color: C.ink, fontSize: 13, fontWeight: '700', fontFamily: F.body },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heading: { fontSize: 20, fontWeight: '900', color: C.ink, fontFamily: F.round },
  badge: { paddingHorizontal: 14, paddingVertical: 4, borderRadius: 999, borderWidth: 2 },
  badgeText: { fontSize: 13, fontWeight: '900', fontFamily: F.body },
  step: { flexDirection: 'row', gap: 10 },
  stepNo: { width: 26, height: 26, borderRadius: 13, backgroundColor: C.ink, color: C.paper, textAlign: 'center', lineHeight: 26, fontWeight: '700', overflow: 'hidden', fontFamily: F.mono },
  stepBody: { flex: 1, gap: 2 },
  stepTitle: { fontSize: 15, fontWeight: '900', color: C.ink, fontFamily: F.body },
  body: { fontSize: 16, color: C.ink, lineHeight: 26, fontFamily: F.body },
  source: { paddingTop: 10, borderTopWidth: 2, borderTopColor: C.line, borderStyle: 'dashed', gap: 2 },
  link: { fontSize: 14, color: C.ink, textDecorationLine: 'underline', lineHeight: 20, fontFamily: F.body },
});
