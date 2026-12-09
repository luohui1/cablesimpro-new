import lvArmourEvidence from '../../backend/kernel/catalogue_core/catalogues/prysmian_lv_mixed_armour_evidence.json' with { type: 'json' };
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
  cad: 'verified' | 'nominal' | 'nominal-step' | 'not-verified';
  source: { label: string; url: string };
  next?: 'import';
  seriesLinks?: { id: string; label: string }[];
}

const peopleSeries = (...designations: string[]) => designations.map(label => ({
  id: `s-people-mv-8k7-15-${label.toLowerCase()}-3c`, label,
}));

const peopleManufacturer = { label: '人民电缆集团（厂家）', url: 'https://www.rmcable.com/' };
const jiangnanLv = { label: '江南电缆低压目录', url: 'https://www.jncable.com.cn/cn/prodetails/38/5.html' };
const jiangnanMv = { label: '江南电缆中压目录', url: 'https://www.jncable.com.cn/cn/prodetails/37/4.html' };
const prysmian = { label: '普睿司曼 · 厂家表第 3 页', url: 'https://cn.prysmian.cn/sites/cn.prysmian.com/files/media/documents/Power%20Cable.pdf#page=3' };
const prysmianMvUnarmoured = { label: '普睿司曼 · 厂家表第 17 页', url: 'https://cn.prysmian.com/sites/default/files/atoms/files/Power%20Cable.pdf#page=17' };
const prysmianMixed = { label: '普睿司曼 · 厂家表第 5 页', url: prysmian.url.replace('#page=3', '#page=5') };
const mixedSeries = (suffix: '3p1' | '4p1') => ['YJV', 'YJLV'].map(label => ({
  id: `s-lv-prysmian-${label.toLowerCase()}-${suffix}`, label,
}));
const prysmianArmourMixed = { label: '普睿司曼 · 厂家表第 9 页', url: lvArmourEvidence.source.url };
const prysmianArmourAreas = [...new Set(lvArmourEvidence.tables.flatMap(table => table.rows.map(row => `${row[0]}+${row[1]}`)))].join('、');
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
    scope: voltage === '6/10 kV' ? '厂家三芯铜／铝无铠目录。屏蔽及成缆参数未齐，不接入参考计算。' : '厂家有目录范围。成缆节距、各芯屏蔽纵向电阻及分层参数待补。',
    evidence: 'catalogue', cad: 'not-verified', source: voltage === '6/10 kV' ? prysmianMvUnarmoured : jiangnanMv },
  { id: `mv-${voltage}-armour`, voltage, designation: 'YJV22 / YJLV22', cores: '三芯',
    scope: armourScope(voltage),
    evidence: 'catalogue', cad: 'not-verified', source: prysmianMv },
]);

export const mainstreamFamilies: MainstreamFamily[] = [
  { id: 'lv-xlpe-single', voltage: '0.6/1 kV', designation: 'YJV / YJLV', cores: '单芯',
    scope: '可看铜／铝单芯结构草稿。两款 1×240 已生成三层名义包络；不含真实绞线，暂不接入低压无屏蔽稳态。',
    seriesLinks: [{ id: 's-lv-prysmian-yjv', label: 'YJV' }, { id: 's-lv-prysmian-yjlv', label: 'YJLV' }],
    evidence: 'structure', cad: 'nominal', source: prysmian },
  { id: 'lv-xlpe-multi', voltage: '0.6/1 kV', designation: 'YJV / YJLV', cores: '3 / 4 / 5 芯，3+1 / 3+2 / 4+1',
    scope: '厂家有等截面和分截面系列；低压无屏蔽、分截面与扇形导体目前不接入地下稳态方法。',
    evidence: 'catalogue', cad: 'not-verified', source: jiangnanLv },
  { id: 'lv-prysmian-3p1', voltage: '0.6/1 kV', designation: 'YJV / YJLV（分截面）', cores: '3+1 芯',
    scope: '70+35、120+70、185+95、240+120 mm²。铜／铝 3×240+1×120 名义 STEP 已回读。芯位、填充和护套是设计假设，不计算载流量。',
    seriesLinks: mixedSeries('3p1'),
    evidence: 'structure', cad: 'nominal-step', source: prysmianMixed },
  { id: 'lv-prysmian-4p1', voltage: '0.6/1 kV', designation: 'YJV / YJLV（分截面）', cores: '4+1 芯',
    scope: '70+35、120+70、185+95、240+120 mm²。铜／铝 4×240+1×120 名义 STEP 已回读。芯位、填充和护套是设计假设，不计算载流量。',
    seriesLinks: mixedSeries('4p1'),
    evidence: 'structure', cad: 'nominal-step', source: prysmianMixed },
  { id: 'lv-xlpe-armour', voltage: '0.6/1 kV', designation: 'YJV22 / YJLV22', cores: '3 / 4 / 5 芯，3+1 / 3+2 / 4+1',
    scope: '厂家有钢带铠装规格；没有完整绕包和芯线布置前，不把目录外径当制造级模型。',
    evidence: 'catalogue', cad: 'not-verified', source: jiangnanLv },
  { id: 'lv-prysmian-mixed-armour', voltage: '0.6/1 kV', designation: 'YJV22 / YJLV22（分截面）', cores: '3+1 / 4+1 芯',
    scope: `厂家表核对 ${prysmianArmourAreas} mm²（主线芯+接地线芯）。仅目录证据，无模型和复算。`,
    evidence: 'catalogue', cad: 'not-verified', source: prysmianArmourMixed },
  { id: 'lv-pvc', voltage: '0.6/1 kV', designation: 'VV / VLV / VV22 / VLV22', cores: '多芯',
    scope: 'PVC 绝缘族单独登记，不借用 XLPE 温限与物性。',
    evidence: 'catalogue', cad: 'not-verified', source: { label: '人民电器低压 PVC 手册', url: 'https://www.peopleele.com/pdf/sh/dxdl/0.6-1kV%20julvyi.pdf#page=2' } },
  ...mainstreamMv.filter(row => row.voltage === '6/10 kV'),
  { id: 'mv-6-10-yjv22-reference', voltage: '6/10 kV', designation: 'YJV22（软件工程参考）', cores: '三芯铜、双钢带铠装',
    scope: '3×240、3×300 均已做单回直埋参考复算。目录尺寸与软件补充假设分开，不是厂家载流量。',
    seriesLinks: [{ id: 's-prysmian-6-10-yjv22-3c-reference', label: '打开参考结构' }],
    evidence: 'steady', cad: 'not-verified', source: prysmianMv },
  { id: 'mv-people-bare-cu', voltage: '8.7/15 kV', designation: 'YJV（人民电缆）', cores: '三芯铜',
    scope: '手册表 2，25–400 mm²。11 个规格按补充假设做过单回直埋参考复算。',
    seriesLinks: peopleSeries('YJV'),
    evidence: 'steady', cad: 'not-verified', source: peopleManufacturer },
  { id: 'mv-people-bare-al', voltage: '8.7/15 kV', designation: 'YJLV（人民电缆）', cores: '三芯铝',
    scope: '手册表 2，25–400 mm²。缺屏蔽纵向电阻依据，不套用铜芯计算。',
    seriesLinks: peopleSeries('YJLV'),
    evidence: 'structure', cad: 'not-verified', source: peopleManufacturer },
  { id: 'mv-people-armour-cu', voltage: '8.7/15 kV', designation: 'YJV22（人民电缆）', cores: '三芯铜',
    scope: '手册表 3，25–400 mm²。10 个规格按补充假设做过单回直埋参考复算；3×50 超出填充／内衬适用范围。',
    seriesLinks: peopleSeries('YJV22'),
    evidence: 'steady', cad: 'not-verified', source: peopleManufacturer },
  { id: 'mv-people-armour-al', voltage: '8.7/15 kV', designation: 'YJLV22（人民电缆）', cores: '三芯铝',
    scope: '手册表 3，25–400 mm²。缺屏蔽纵向电阻依据，不套用铜芯计算。',
    seriesLinks: peopleSeries('YJLV22'),
    evidence: 'structure', cad: 'not-verified', source: peopleManufacturer },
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
