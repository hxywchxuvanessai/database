import { Link, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import CompanySearch from '@/components/company-search';

export default function CompanyPage() {
  const { name, embed } = useLocalSearchParams<{ name?: string; embed?: string }>();
  const company = typeof name === 'string' ? name.trim() : '';
  if (company && company.length <= 66) {
    return <CompanySearch key={company} initialCompany={company} embedded={embed === '1'} />;
  }
  return (
    <SafeAreaView>
      <View style={{ padding: 20, gap: 12 }}>
        <Text>找不到可用的公司名稱。</Text>
        <Link href="/">回到裁罰地圖</Link>
      </View>
    </SafeAreaView>
  );
}
