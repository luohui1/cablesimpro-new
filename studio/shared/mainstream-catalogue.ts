import mvEvidence from '../../backend/kernel/catalogue_core/catalogues/prysmian_mv_steel_tape_evidence.json' with { type: 'json' };

// Coverage guide, not an engineering model or a list of manufacturer guarantees.
// Each status is for the exact scope in its row, not every construction sold under the designation.
export interface MainstreamFamily {
  id: string;
  voltage: string;
  designation: string;
  cores: string;
  scope: string;
  evidence: 'catalogue' | 'structure' | 'steady';
  cad: 'verified' | 'not-verified';
  source: { label: string; url: string };
  next?: 'import';
  seriesLinks?: { id: string; label: string }[];
}

const peopleSeries = (...designations: string[]) => designations.map(label => ({
  id: `s-people-mv-8k7-15-${label.toLowerCase()}-3c`, label,
}));

const jiangnanLv = { label: '江南电缆低压目录', url: 'https://www.jncable.com.cn/cn/prodetails/38/5.html' };
const jiangnanMv = { label: '江南电缆中压目录', url: 'https://www.jncable.com.cn/cn/prodetails/37/4.html' };
const prysmian = { label: '普睿司曼 · 厂家表第 3 页', url: 'https://cn.prysmian.cn/sites/cn.prysmian.com/files/media/documents/Power%20Cable.pdf#page=3' };
const prysmianMv = { label: '普睿司曼 · 厂家表第 19 页', url: mvEvidence.source.url };
const armourScope = (voltage: string) => {
  const identifier = voltage.replace(' kV', '');
  const rows = mvEvidence.tables[0].rows.filter(row => String(row[0]).split(', ').includes(identifier));
  return `已核表：${rows.map(row => `3×${row[1]}（外径约 ${row[10]} mm）`).join('、')}。屏蔽分层和成缆参数未齐，暂不直接求解。`;
};
const mainstreamMv = ['6/10 kV', '26/35 kV'].flatMap((voltage): MainstreamFamily[] => [
  { id: `mv-${voltage}-single`, voltage, designation: 'YJV / YJLV', cores: '单芯',
    scope: '厂家有目录范围。普通铜带／铜丝屏蔽不能套用现有管状金属护套方法。',
    evidence: 'catalogue', cad: 'not-verified', source: jiangnanMv },
  { id: `mv-${voltage}-three`, voltage, designation: 'YJV / YJLV', cores: '三芯',
    scope: '厂家有目录范围。成缆节距、各芯屏蔽纵向电阻及分层参数待补。',
    evidence: 'catalogue', cad: 'not-verified', source: jiangnanMv },
  { id: `mv-${voltage}-armour`, voltage, designation: 'YJV22 / YJLV22', cores: '三芯',
    scope: armourScope(voltage),
    evidence: 'catalogue', cad: 'not-verified', source: prysmianMv },
]);

export const mainstreamFamilies: MainstreamFamily[] = [
  { id: 'lv-xlpe-single', voltage: '0.6/1 kV', designation: 'YJV / YJLV', cores: '单芯',
    scope: '可看铜／铝单芯结构草稿。两款 1×240 已生成三层名义包络；不含真实绞线，暂不接入低压无屏蔽稳态。',
    seriesLinks: [{ id: 's-lv-prysmian-yjv', label: 'YJV' }, { id: 's-lv-prysmian-yjlv', label: 'YJLV' }],
    evidence: 'structure', cad: 'verified', source: prysmian },
  { id: 'lv-xlpe-multi', voltage: '0.6/1 kV', designation: 'YJV / YJLV', cores: '3 / 4 / 5 芯，3+1 / 3+2 / 4+1',
    scope: '厂家有等截面和分截面系列；低压无屏蔽、分截面与扇形导体目前不接入地下稳态方法。',
    evidence: 'catalogue', cad: 'not-verified', source: jiangnanLv },
  { id: 'lv-xlpe-armour', voltage: '0.6/1 kV', designation: 'YJV22 / YJLV22', cores: '3 / 4 / 5 芯，3+1 / 3+2 / 4+1',
    scope: '厂家有钢带铠装规格；没有完整绕包和芯线布置前，不把目录外径当制造级模型。',
    evidence: 'catalogue', cad: 'not-verified', source: jiangnanLv },
  { id: 'lv-pvc', voltage: '0.6/1 kV', designation: 'VV / VLV / VV22 / VLV22', cores: '多芯',
    scope: 'PVC 绝缘族单独登记，不借用 XLPE 温限与物性。',
    evidence: 'catalogue', cad: 'not-verified', source: { label: '人民电器低压 PVC 手册', url: 'https://www.peopleele.com/pdf/sh/dxdl/0.6-1kV%20julvyi.pdf#page=2' } },
  ...mainstreamMv.filter(row => row.voltage === '6/10 kV'),
  { id: 'mv-people-bare', voltage: '8.7/15 kV', designation: 'YJV / YJLV', cores: '三芯',
    scope: '人民电缆手册表 2，25–400 mm²。铜芯 11 个规格已做单回直埋参考复算；铝芯缺屏蔽纵向电阻依据。',
    seriesLinks: peopleSeries('YJV', 'YJLV'),
    evidence: 'structure', cad: 'not-verified', source: { label: '人民电缆集团（厂家）', url: 'https://www.rmcable.com/' } },
  { id: 'mv-people-armour', voltage: '8.7/15 kV', designation: 'YJV22 / YJLV22', cores: '三芯',
    scope: '人民电缆手册表 3，25–400 mm²。铜芯 10 个规格已做单回直埋参考复算；3×50 超填充／内衬适用范围，铝芯缺屏蔽纵向电阻。',
    seriesLinks: peopleSeries('YJV22', 'YJLV22'),
    evidence: 'structure', cad: 'not-verified', source: { label: '人民电缆集团（厂家）', url: 'https://www.rmcable.com/' } },
  { id: 'mv-huayuan-armour', voltage: '8.7/15 kV', designation: 'YJV22（华远）', cores: '三芯',
    scope: '35–400 mm² 内置参考结构已复算单回直埋；对应版本做过原生 STEP 回读，不代表逐根绞线实物。',
    evidence: 'steady', cad: 'verified', source: { label: '江苏华远结构表', url: 'http://jshydlyxgs.com/showproduct.asp?id=49' } },
  { id: 'mv-15-single', voltage: '8.7/15 kV', designation: 'YJV / YJLV', cores: '单芯',
    scope: '普通铜带／铜丝屏蔽不是现有管状金属护套方法，按目录参考，不标可算。',
    evidence: 'catalogue', cad: 'not-verified', source: jiangnanMv },
  { id: 'mv-20-teaching', voltage: '12/20 kV', designation: 'YJL02', cores: '单芯',
    scope: '1×240、1×400 光滑铝套演示结构有直埋复算，不代表厂家完整数据或同电压其他型号。',
    evidence: 'steady', cad: 'not-verified', source: { label: '泰开型号口径', url: 'https://www.taikaidianlan.com/index.php?c=show&id=211' } },
  ...mainstreamMv.filter(row => row.voltage === '26/35 kV'),
  { id: 'hv-110-lead', voltage: '64/110 kV', designation: 'YJQ02', cores: '单芯',
    scope: '1×800 典型光滑铅套结构有地下稳态及原生 STEP 回读；不是系列全覆盖。',
    evidence: 'steady', cad: 'verified', source: { label: '中环高压系列', url: 'http://www.zhtzdl.com/cable/gaoya/97.html' } },
  { id: 'hv-110-corrugated', voltage: '64/110 kV', designation: 'ZC-YJLW03-Z', cores: '单芯',
    scope: '起帆 1×800 用明示波纹间隙参数做过直埋参考计算；波纹实体未验证。',
    evidence: 'steady', cad: 'not-verified', source: { label: '上海起帆电缆（厂家）', url: 'https://www.sh-qfdl.com/' } },
];
