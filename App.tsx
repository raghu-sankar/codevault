import React, { useEffect, useState } from 'react';
import {
  Alert, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, TextInputProps, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';

type Kind = 'snippet' | 'bug';
type Entry = {
  id: string; kind: Kind; title: string; language: string; tags: string[];
  errorText?: string; code: string; fixNotes: string; updatedAt: number;
};
type Draft = Omit<Entry, 'tags' | 'updatedAt'> & { tags: string };

const KEY = 'notebook.entries.v1';
const LANGS = ['C', 'C++', 'Java', 'Python', 'JavaScript', 'TypeScript', 'HTML/CSS', 'SQL', 'Bash', 'Other'];
const C = { bg: '#0f141b', card: '#171e28', line: '#2a3441', text: '#e2e8f0', dim: '#8b99ad', accent: '#7dd3fc', code: '#0a0e13', red: '#fca5a5', redBg: '#3a1a1f' };
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

const seed = (id: string, kind: Kind, title: string, language: string, tags: string[], code: string, fixNotes: string, errorText?: string): Entry =>
  ({ id, kind, title, language, tags, code, fixNotes, errorText, updatedAt: Date.now() });

const STARTERS: Entry[] = [
  seed('s1', 'snippet', 'Swap two values with pointers', 'C', ['pointers', 'functions'],
    String.raw`#include <stdio.h>

void swap(int *a, int *b) {
    int t = *a;
    *a = *b;
    *b = t;
}

int main(void) {
    int x = 3, y = 7;
    swap(&x, &y);
    printf("%d %d\n", x, y);  /* 7 3 */
    return 0;
}`, 'Pass addresses (&x) so the function can change the caller\'s variables.'),
  seed('s2', 'bug', 'undefined reference to sqrt', 'C', ['gcc', 'linker'],
    'gcc main.c -o main -lm', 'The math library must be linked with -lm. Put it after the source files.',
    "/usr/bin/ld: main.c:(.text+0x1f): undefined reference to `sqrt'\ncollect2: error: ld returned 1 exit status"),
  seed('s3', 'snippet', 'Search text inside files', 'Bash', ['linux', 'cli'],
    'grep -rn --include="*.c" "malloc" .', '-r searches folders, -n shows line numbers, --include limits file types.'),
  seed('s4', 'snippet', 'Center a box with flexbox', 'HTML/CSS', ['css', 'layout'],
    '<div class="wrap">\n  <div class="box">Hi</div>\n</div>\n\n<style>\n.wrap {\n  display: flex;\n  justify-content: center;\n  align-items: center;\n  min-height: 100vh;\n}\n</style>',
    'justify-content works on the main axis, align-items on the cross axis.'),
];

// Returns a clean Entry, or null if the object is not a valid one.
function toEntry(v: any): Entry | null {
  const strings = ['id', 'title', 'language', 'code', 'fixNotes'];
  if (!v || !strings.every(k => typeof v[k] === 'string')) return null;
  if ((v.kind !== 'snippet' && v.kind !== 'bug') || !Array.isArray(v.tags)) return null;
  return {
    id: v.id, kind: v.kind, title: v.title, language: v.language, code: v.code, fixNotes: v.fixNotes,
    tags: v.tags.filter((t: unknown) => typeof t === 'string'),
    errorText: typeof v.errorText === 'string' ? v.errorText : undefined,
    updatedAt: Number.isFinite(v.updatedAt) ? v.updatedAt : Date.now(),
  };
}

function Btn({ label, onPress, on, danger }: { label: string; onPress: () => void; on?: boolean; danger?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => [s.btn, on && s.btnOn, danger && { borderColor: C.red }, pressed && { opacity: 0.6 }]}>
      <Text style={[s.btnText, on && { color: C.bg }, danger && { color: C.red }]}>{label}</Text>
    </Pressable>
  );
}

const Pills = ({ children }: { children: React.ReactNode }) => (
  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}
    contentContainerStyle={s.row} keyboardShouldPersistTaps="handled">{children}</ScrollView>
);

const Code = ({ text }: { text: string }) => (
  <ScrollView horizontal style={s.codeBox}><Text selectable style={s.code}>{text}</Text></ScrollView>
);

function Field({ label, mono, ...props }: TextInputProps & { label: string; mono?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.dim}>{label}</Text>
      <TextInput {...props} placeholderTextColor={C.dim} textAlignVertical={props.multiline ? 'top' : 'center'}
        style={[s.input, props.multiline && { minHeight: 90 }, mono && s.code]}
        {...(mono && { autoCapitalize: 'none', autoCorrect: false, spellCheck: false })} />
    </View>
  );
}

function Notebook() {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | Kind>('all');
  const [tag, setTag] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (raw === null) {
          await AsyncStorage.setItem(KEY, JSON.stringify(STARTERS));
          setEntries(STARTERS);
        } else {
          setEntries(JSON.parse(raw));
        }
      } catch {
        // Leave entries as null so saved data is never overwritten.
        Alert.alert('Could not load your notebook', 'Close the app and open it again.');
      }
    })();
  }, []);

  const persist = async (next: Entry[]) => {
    setEntries(next);
    try { await AsyncStorage.setItem(KEY, JSON.stringify(next)); }
    catch { Alert.alert('Save failed', 'This change was not stored. Export a backup.'); }
  };

  const all = entries ?? [];
  const tags = [...new Set(all.flatMap(e => e.tags))].sort();
  const activeTag = tag && tags.includes(tag) ? tag : null;
  const q = query.trim().toLowerCase();
  const shown = all
    .filter(e => (kind === 'all' || e.kind === kind) && (!activeTag || e.tags.includes(activeTag)))
    .filter(e => [e.title, e.language, ...e.tags, e.errorText, e.code, e.fixNotes].join('\n').toLowerCase().includes(q))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const open = all.find(e => e.id === openId);

  const edit = (e?: Entry) => {
    setDirty(false);
    setDraft(e ? { ...e, tags: e.tags.join(', ') }
      : { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, kind: 'snippet', title: '', language: 'C', tags: '', code: '', fixNotes: '' });
  };
  const change = (patch: Partial<Draft>) => { setDirty(true); setDraft(d => d && { ...d, ...patch }); };

  const save = () => {
    if (!draft || !entries) return;
    if (!draft.title.trim()) return Alert.alert('Add a title', 'A title is needed to save.');
    const entry: Entry = {
      ...draft, title: draft.title.trim(), updatedAt: Date.now(),
      tags: [...new Set(draft.tags.split(',').map(t => t.trim().toLowerCase()).filter(Boolean))],
      errorText: draft.kind === 'bug' ? draft.errorText : undefined,
    };
    persist([entry, ...entries.filter(e => e.id !== entry.id)]);
    setOpenId(entry.id);
    setDraft(null);
  };

  const closeForm = () => {
    if (!dirty) return setDraft(null);
    Alert.alert('Discard changes?', undefined, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => setDraft(null) },
    ]);
  };

  const remove = (id: string) => Alert.alert('Delete entry?', 'This cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { persist(all.filter(e => e.id !== id)); setOpenId(null); } },
  ]);

  const copy = async (text: string) => {
    await Clipboard.setStringAsync(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const exportAll = async () => {
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
      const file = new File(Paths.cache, 'snippet-notebook-backup.json');
      file.create({ overwrite: true });
      await file.write(JSON.stringify(all, null, 2));
      await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' });
    } catch (err: any) { Alert.alert('Export failed', err.message); }
  };

  const importFile = async () => {
    if (!entries) return;
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (res.canceled) return;
      const data = JSON.parse(await new File(res.assets[0].uri).text());
      if (!Array.isArray(data)) throw new Error('The file must contain a list of entries.');
      const valid = data.map(toEntry).filter((e): e is Entry => e !== null);
      if (!valid.length) throw new Error('No valid entries found.');
      // Merge by id; the newer version wins.
      const map = new Map(entries.map(e => [e.id, e]));
      let count = 0;
      valid.forEach(e => {
        const old = map.get(e.id);
        if (!old || e.updatedAt > old.updatedAt) { map.set(e.id, e); count++; }
      });
      await persist([...map.values()]);
      Alert.alert('Import finished', `${count} added or updated, ${data.length - valid.length} invalid skipped.`);
    } catch (err: any) { Alert.alert('Import failed', err.message); }
  };

  return (
    <SafeAreaView style={s.screen}>
      <StatusBar style="light" />
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={s.h1}>Notebook</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn label="Import" onPress={importFile} />
          <Btn label="Export" onPress={exportAll} />
        </View>
      </View>
      <TextInput value={query} onChangeText={setQuery} placeholder="Search title, tags, code, errors"
        placeholderTextColor={C.dim} autoCapitalize="none" autoCorrect={false} style={[s.input, { marginHorizontal: 16 }]} />
      <Pills>
        {(['all', 'snippet', 'bug'] as const).map(k => (
          <Btn key={k} label={{ all: 'All', snippet: 'Snippets', bug: 'Bugs' }[k]} on={kind === k} onPress={() => setKind(k)} />
        ))}
      </Pills>
      <Pills>
        {tags.map(t => <Btn key={t} label={`#${t}`} on={activeTag === t} onPress={() => setTag(activeTag === t ? null : t)} />)}
      </Pills>

      <FlatList data={shown} keyExtractor={e => e.id} contentContainerStyle={{ padding: 16, paddingBottom: 100, gap: 10 }}
        ListEmptyComponent={<Text style={s.dim}>{entries ? 'No matches. Clear the filters or add a new entry.' : 'Loading…'}</Text>}
        renderItem={({ item: e }) => (
          <Pressable onPress={() => setOpenId(e.id)} style={[s.card, e.kind === 'bug' && { borderLeftColor: C.red, borderLeftWidth: 3 }]}>
            <Text style={s.title}>{e.title}</Text>
            <Text style={s.dim}>{e.language}  {e.tags.map(t => `#${t}`).join(' ')}</Text>
            <Text numberOfLines={2} style={[s.code, { color: C.dim }]}>{e.errorText || e.code}</Text>
          </Pressable>
        )} />
      {entries && <Pressable style={s.fab} onPress={() => edit()}><Text style={s.fabText}>+ New</Text></Pressable>}

      {/* One modal for both views: stacked modals are unreliable on iOS. */}
      <Modal visible={!!draft || !!open} animationType="slide" onRequestClose={() => (draft ? closeForm() : setOpenId(null))}>
        <SafeAreaProvider>
          <SafeAreaView style={s.screen}>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
              {draft ? (
                <>
                  <View style={[s.row, { justifyContent: 'space-between' }]}>
                    <Btn label="Cancel" onPress={closeForm} />
                    <Btn label="Save" on onPress={save} />
                  </View>
                  <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Btn label="Snippet" on={draft.kind === 'snippet'} onPress={() => change({ kind: 'snippet' })} />
                      <Btn label="Bug" on={draft.kind === 'bug'} onPress={() => change({ kind: 'bug' })} />
                    </View>
                    <ScrollView horizontal contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
                      {LANGS.map(l => <Btn key={l} label={l} on={draft.language === l} onPress={() => change({ language: l })} />)}
                    </ScrollView>
                    <Field label="Title" value={draft.title} onChangeText={title => change({ title })} />
                    <Field label="Tags, separated by commas" autoCapitalize="none" value={draft.tags} onChangeText={t => change({ tags: t })} />
                    {draft.kind === 'bug' && <Field label="Error message" mono multiline value={draft.errorText} onChangeText={errorText => change({ errorText })} />}
                    <Field label="Code" mono multiline value={draft.code} onChangeText={code => change({ code })} />
                    <Field label="Fix notes" multiline value={draft.fixNotes} onChangeText={fixNotes => change({ fixNotes })} />
                  </ScrollView>
                </>
              ) : open ? (
                <>
                  <View style={[s.row, { justifyContent: 'space-between' }]}>
                    <Btn label="Close" onPress={() => setOpenId(null)} />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Btn label="Edit" onPress={() => edit(open)} />
                      <Btn label="Delete" danger onPress={() => remove(open.id)} />
                    </View>
                  </View>
                  <ScrollView contentContainerStyle={s.body}>
                    <Text style={s.h1}>{open.title}</Text>
                    <Text style={s.dim}>{open.language}  {open.tags.map(t => `#${t}`).join(' ')}</Text>
                    {open.kind === 'bug' && !!open.errorText && (
                      <View style={s.error}><Text selectable style={[s.code, { color: C.red }]}>{open.errorText}</Text></View>
                    )}
                    <Code text={open.code} />
                    <Btn label={copied ? 'Copied ✓' : 'Copy Code'} on onPress={() => copy(open.code)} />
                    <Text style={s.title}>Fix notes</Text>
                    <Text selectable style={s.text}>{open.fixNotes || 'No notes yet. Tap Edit to add some.'}</Text>
                  </ScrollView>
                </>
              ) : null}
            </KeyboardAvoidingView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return <SafeAreaProvider><Notebook /></SafeAreaProvider>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  body: { padding: 16, gap: 14, paddingBottom: 40 },
  h1: { color: C.text, fontSize: 24, fontWeight: '700' },
  title: { color: C.text, fontSize: 16, fontWeight: '600' },
  text: { color: C.text, fontSize: 15, lineHeight: 23 },
  dim: { color: C.dim, fontSize: 13 },
  card: { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, borderRadius: 10, padding: 14, gap: 6 },
  input: { backgroundColor: C.card, color: C.text, borderColor: C.line, borderWidth: 1, borderRadius: 8, padding: 12 },
  btn: { borderWidth: 1, borderColor: C.line, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 9, alignItems: 'center' },
  btnOn: { backgroundColor: C.accent, borderColor: C.accent },
  btnText: { color: C.text, fontWeight: '600' },
  codeBox: { backgroundColor: C.code, borderColor: C.line, borderWidth: 1, borderRadius: 8, padding: 12 },
  code: { fontFamily: MONO, color: C.text, fontSize: 13, lineHeight: 19 },
  error: { backgroundColor: C.redBg, borderColor: C.red, borderWidth: 1, borderRadius: 8, padding: 12 },
  fab: { position: 'absolute', right: 20, bottom: 32, backgroundColor: C.accent, borderRadius: 28, paddingHorizontal: 22, paddingVertical: 15, elevation: 4 },
  fabText: { color: C.bg, fontWeight: '700', fontSize: 16 },
});