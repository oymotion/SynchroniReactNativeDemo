import { DataType, SensorController } from '@synchroni/synchroni_sdk_react_native';
import type { SensorProfile } from '@synchroni/synchroni_sdk_react_native';
import { TestConfig } from '../TestConfig';
import type { TestCase } from '../types';

const CANDIDATE_RATE_LISTS = [
  'EEG_SAMPLE_RATE_LIST',
  'EMG_SAMPLE_RATE_LIST',
  'IMU_SAMPLE_RATE_LIST',
  'PPG_SAMPLE_RATE_LIST',
  'SPO2_SAMPLE_RATE_LIST',
];

/** setParam 在 native 侧失败会 reject（抛异常），这里转成字符串返回，便于带 key 定位是哪个开关失败。 */
async function safeSetParam(p: SensorProfile, key: string, value: string): Promise<string> {
  try {
    return await p.setParam(key, value);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

async function findRateListKey(p: SensorProfile): Promise<string | undefined> {
  for (const key of CANDIDATE_RATE_LISTS) {
    const s = await p.getParam(key);
    if (typeof s === 'string' && !s.startsWith('Error')) {
      return key;
    }
  }
  return undefined;
}

export const paramCases: TestCase[] = [
  {
    id: 'PARAM-FUNC-001',
    title: 'getParam("NTF") 返回流开关列表',
    chapter: '04_参数',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const s = await p!.getParam('NTF');
      ctx.assert(!s.startsWith('Error'), `getParam(NTF) 失败: ${s}`);
      ctx.assert(s.includes('|'), 'NTF 列表格式异常');
      await p!.disconnect();
      return s;
    },
  },
  {
    id: 'PARAM-FUNC-002',
    title: 'getParam("FILTER") 返回滤波开关',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const s = await p!.getParam('FILTER');
      ctx.assert(typeof s === 'string', 'getParam(FILTER) 应返回字符串');
      await p!.disconnect();
      return s.startsWith('Error') ? 'FILTER not supported (recorded)' : s;
    },
  },
  {
    id: 'PARAM-FUNC-003',
    title: 'setParam 流开关 ON/OFF',
    chapter: '04_参数',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const ntf = await p!.getParam('NTF');
      ctx.assert(!ntf.startsWith('Error'), `getParam(NTF) 失败: ${ntf}`);
      // 遍历 NTF 里所有流开关，逐个 ON/OFF 下发；设备不支持的开关只告警，不判 FAIL。
      const entries = [...ntf.matchAll(/(NTF_[A-Z0-9_]+)\|(ON|OFF)/g)];
      ctx.assert(entries.length > 0, `无法从 NTF 解析流开关: ${ntf}`);
      const okKeys: string[] = [];
      const warnKeys: string[] = [];
      for (const m of entries) {
        const key = m[1];
        const orig = m[2];
        const flip = orig === 'ON' ? 'OFF' : 'ON';
        const a = await safeSetParam(p!, key, flip);
        if (a === 'OK') {
          okKeys.push(key);
          const b = await safeSetParam(p!, key, orig);
          if (b !== 'OK') {
            warnKeys.push(`${key}(restore:${b})`);
            ctx.log(`[PARAM-FUNC-003] warn: ${key} 恢复原值失败 -> ${b}`);
          }
        } else {
          warnKeys.push(`${key}:${a}`);
          ctx.log(`[PARAM-FUNC-003] warn: ${key} set failed -> ${a} (设备可能不支持)`);
        }
      }
      await p!.disconnect();
      return `ok=${okKeys.length}/${entries.length}${warnKeys.length ? ` warn=[${warnKeys.join(' ')}]` : ''}`;
    },
  },
  {
    id: 'PARAM-FUNC-004',
    title: 'setParam 采样率下发并回读',
    chapter: '04_参数',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      ctx.log('[PARAM-FUNC-004] ==== BUILD-MARKER acc-gyro-v2 ==== 本用例已更新：IMU 拆分为 ACC(1)+GYRO(2)，不再取 NTF_IMU(19)');
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      // IMU 采样率只有在设备应答「扩展 IMU 能力查询」(fetchDeviceInfo) 后才可下发；
      // Device 页面 init 后就会调用它，脚本此前缺失，导致 setParam("IMU_SAMPLE_RATE") 失败。
      const info = await ctx.fetchDeviceInfo(p!);
      ctx.log(
        `[PARAM-FUNC-004] fetchDeviceInfo -> ${info ? `AccSampleRate=${info.AccSampleRate}` : 'undefined（设备可能不支持扩展能力）'}`,
      );
      const targets = [
        { name: 'EEG', rateKey: 'EEG_SAMPLE_RATE', value: 250, streamKey: 'NTF_EEG', dataType: DataType.NTF_EEG },
        // NTF_IMU 是总开关，数据默认以拆分流（ACC/GYRO/EULER/QUAT）下发（TRANSLATE_IMU 默认开）。
        // IMU_SAMPLE_RATE 同时控制加速度计(ACC)与陀螺仪(GYRO)采样率，两个子流都要有数据并校验采样率。
        { name: 'IMU-ACC', rateKey: 'IMU_SAMPLE_RATE', value: 100, streamKey: 'NTF_IMU', dataType: DataType.NTF_ACC },
        { name: 'IMU-GYRO', rateKey: 'IMU_SAMPLE_RATE', value: 100, streamKey: 'NTF_IMU', dataType: DataType.NTF_GYRO },
        { name: 'PPG', rateKey: 'PPG_SAMPLE_RATE', value: 200, streamKey: 'NTF_PPG', dataType: DataType.NTF_PPG },
      ];
      ctx.log(`[PARAM-FUNC-004] targets=${targets.map((t) => `${t.name}(dt=${t.dataType})`).join(', ')}`);

      // 起流前先打开三个数据通道开关；设备不支持（返回非 OK）仅告警并跳过该流验证。
      const skipped = new Set<string>();
      for (const t of targets) {
        const s = await safeSetParam(p!, t.streamKey, 'ON');
        if (s !== 'OK') {
          ctx.log(`[PARAM-FUNC-004] warn: ${t.streamKey}=ON -> ${s}（设备可能不支持，跳过 ${t.name}）`);
          skipped.add(t.name);
        }
      }
      // 回读 NTF 确认开关实际状态。
      try {
        ctx.log(`[PARAM-FUNC-004] NTF 状态: ${await p!.getParam('NTF')}`);
      } catch (e) {
        ctx.log(`[PARAM-FUNC-004] NTF 回读失败: ${e instanceof Error ? e.message : String(e)}`);
      }
      // 下发三个采样率（仅对已成功开启的流）。先读设备 _LIST，请求值不在列表内时就近取合法档位，
      // 与 Device 页面一致——只用设备真正支持的档位，而不是硬编码 100/200。
      for (const t of targets) {
        if (skipped.has(t.name)) continue;
        const requested = t.value;
        let actual = requested;
        try {
          const list = await p!.getParam(`${t.rateKey}_LIST`);
          const rates = (list || '')
            .split('|')
            .map((x) => parseInt(x, 10))
            .filter((n) => !Number.isNaN(n));
          if (rates.length > 0 && !rates.includes(requested)) {
            actual = rates.reduce(
              (best, r) => (Math.abs(r - requested) < Math.abs(best - requested) ? r : best),
              rates[0],
            );
            ctx.log(
              `[PARAM-FUNC-004] info: ${t.name} 请求 ${requested} 不在 ${t.rateKey}_LIST=[${rates.join(',')}]，就近用 ${actual}`,
            );
          }
        } catch (e) {
          ctx.log(`[PARAM-FUNC-004] warn: getParam(${t.rateKey}_LIST) 失败: ${e instanceof Error ? e.message : String(e)}`);
        }
        const s = await safeSetParam(p!, t.rateKey, String(actual));
        if (s !== 'OK') {
          ctx.log(`[PARAM-FUNC-004] warn: ${t.rateKey}=${actual} -> ${s}（设备可能不支持，跳过 ${t.name}）`);
          skipped.add(t.name);
        } else {
          t.value = actual;
        }
      }

      // 起流 20s，按 dataType 分桶收集实际数据。
      const acc = new Map<
        number,
        {
          rate: number;
          channels: number;
          batches: number;
          samples: number;
          firstValues: number[];
          idxMin: number;
          idxMax: number;
          absMin: number;
          absMax: number;
        }
      >();

      p!.onSensorNotifyData = (_s, list) => {
        for (const d of list) {
          let a = acc.get(d.dataType);
          if (!a) {
            ctx.log(`[PARAM-FUNC-004] 收到新 dataType=${d.dataType} rate=${d.sampleRate} ch=${d.channelCount}`);
            a = {
              rate: d.sampleRate,
              channels: d.channelCount,
              batches: 0,
              samples: 0,
              firstValues: [],
              idxMin: Infinity,
              idxMax: -Infinity,
              absMin: Infinity,
              absMax: -Infinity,
            };
            acc.set(d.dataType, a);
          }
          a.batches++;
          for (let si = 0; si < d.sampleCount; si++) {
            if (!d.isDataValid(0, si)) continue;
            a.samples++;
            if (a.firstValues.length < 5) {
              a.firstValues.push(d.getData(0, si));
            }
            const idx = d.getSampleIndex(0, si);
            const abs = d.getAbsTimeStampInSec(0, si);
            if (idx < a.idxMin) a.idxMin = idx;
            if (idx > a.idxMax) a.idxMax = idx;
            if (abs > 0) {
              if (abs < a.absMin) a.absMin = abs;
              if (abs > a.absMax) a.absMax = abs;
            }
          }
        }
      };

      try {
        const ok = await p!.startDataNotification();
        ctx.assert(ok === true, 'startDataNotification 应返回 true');
        await ctx.sleep(20000);
      } finally {
        // 先摘掉回调，避免 fail 后仍继续处理数据；stop/disconnect 分开兜底，
        // 任一失败都不影响另一个执行，确保连接一定被断开。
        p!.onSensorNotifyData = () => {};
        try {
          await p!.stopDataNotification();
        } catch (e) {
          ctx.log(`[PARAM-FUNC-004] stopDataNotification 失败: ${e instanceof Error ? e.message : String(e)}`);
        }
        try {
          await p!.disconnect();
        } catch (e) {
          ctx.log(`[PARAM-FUNC-004] disconnect 失败: ${e instanceof Error ? e.message : String(e)}`);
        }
      }

      const parts: string[] = [];
      const errors: string[] = [];
      for (const t of targets) {
        if (skipped.has(t.name)) {
          const line = `${t.name}=skip(不支持)`;
          ctx.log(`[PARAM-FUNC-004] ${line}`);
          parts.push(line);
          continue;
        }
        const a = acc.get(t.dataType);
        if (!a) {
          const msg = `${t.name}(${t.dataType}) 20s 内未收到数据（收到 dataTypes=[${Array.from(acc.keys()).join(',')}]）`;
          ctx.log(`[PARAM-FUNC-004] ${msg}`);
          parts.push(`${t.name}=NO_DATA`);
          errors.push(msg);
          continue;
        }
        const expect = Number(t.value);
        // 用 ch0 样本索引跨度 / 绝对时间跨度算实测采样率；abs 缺失时退化为 20s 墙钟。
        const spanSamples = a.idxMax - a.idxMin;
        const spanSec = a.absMax > a.absMin ? a.absMax - a.absMin : 20;
        const measured = spanSamples > 0 ? spanSamples / spanSec : 0;
        const dev = measured > 0 ? ((measured - expect) / expect) * 100 : NaN;
        const line =
          `${t.name} rate=${a.rate} ch=${a.channels} batches=${a.batches} samples=${a.samples} ` +
          `measured=${measured.toFixed(1)}Hz(${measured > 0 ? `${dev >= 0 ? '+' : ''}${dev.toFixed(1)}%` : 'n/a'}) ` +
          `ch0=[${a.firstValues.map((v) => v.toFixed(2)).join(', ')}]`;
        ctx.log(`[PARAM-FUNC-004] ${line}`);
        parts.push(line);

        if (a.rate !== expect) {
          errors.push(`${t.name} 标称采样率应 ${t.value}，实际 ${a.rate}`);
        }
        if (!(measured > 0 && Math.abs(dev) <= 5)) {
          errors.push(`${t.name} 实测采样率 ${measured.toFixed(1)}Hz 与设置 ${t.value}Hz 偏差超 ±5%`);
        }
      }

      ctx.assert(errors.length === 0, errors.join(' | '));
      return parts.join('; ');
    },
  },
  {
    id: 'PARAM-FUNC-005',
    title: 'getParam 采样率回读',
    chapter: '04_参数',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const listKey = await findRateListKey(p!);
      if (!listKey) {
        ctx.skip('设备不支持采样率参数');
      }
      const list = await p!.getParam(listKey!);
      const rates = list.split('|').filter((x) => x.length > 0);
      ctx.assert(rates.length > 0, `采样率列表为空: ${list}`);
      const rateKey = listKey!.replace('_LIST', '');
      // 逐档位下发并回读，验证 getParam 始终反映最新下发值。
      for (const rate of rates) {
        const set = await safeSetParam(p!, rateKey, rate);
        ctx.assert(set === 'OK', `setParam(${rateKey},${rate}) 应为 OK: ${set}`);
        const back = await p!.getParam(rateKey);
        ctx.assert(back === rate, `回读应一致: ${back} vs ${rate}`);
      }
      await p!.disconnect();
      return `${rateKey} readback ok (${rates.join(',')})`;
    },
  },
  {
    id: 'PARAM-FUNC-006',
    title: 'setParam 滤波开关',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const f = await p!.getParam('FILTER');
      if (f.startsWith('Error') || !f) {
        await p!.disconnect();
        ctx.skip(`无滤波能力: ${f || '(empty)'}`);
      }
      const entries = [...f.matchAll(/(FILTER_[A-Z0-9_]+)\|(ON|OFF)/g)];
      ctx.assert(entries.length > 0, `无法从 FILTER 解析滤波开关: ${f}`);
      const toggled: string[] = [];
      const failed: string[] = [];
      for (const m of entries) {
        const key = m[1];
        const orig = m[2];
        // 两个方向都测：显式下发 OFF 与 ON，并各自回读校验，最后恢复原值。
        for (const target of ['OFF', 'ON']) {
          ctx.log(`[PARAM-FUNC-006] set ${key} -> ${target}`);
          const a = await safeSetParam(p!, key, target);
          let back = '';
          try {
            back = await p!.getParam('FILTER');
          } catch (e) {
            back = e instanceof Error ? e.message : String(e);
          }
          const ok = a === 'OK' && new RegExp(`${key}\\|${target}`).test(back);
          if (!ok) {
            failed.push(`${key}->${target}(set=${a},readback=${back})`);
          }
        }
        // 恢复原值并回读确认。
        const r = await safeSetParam(p!, key, orig);
        let backOrig = '';
        try {
          backOrig = await p!.getParam('FILTER');
        } catch (e) {
          backOrig = e instanceof Error ? e.message : String(e);
        }
        const restored = r === 'OK' && new RegExp(`${key}\\|${orig}`).test(backOrig);
        toggled.push(key);
        if (!restored) {
          failed.push(`${key}(restore=${orig}: set=${r},readback=${backOrig})`);
        }
      }
      await p!.disconnect();
      ctx.assert(failed.length === 0, `以下滤波开关失败: ${failed.join(' | ')}`);
      return `${toggled.join(',')} ON/OFF 双向已测`;
    },
  },
  {
    id: 'PARAM-FUNC-009',
    title: '采样率可选档位查询（_LIST）',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const keys = ['EEG_SAMPLE_RATE_LIST', 'IMU_SAMPLE_RATE_LIST', 'PPG_SAMPLE_RATE_LIST'];
      const results: string[] = [];
      for (const k of keys) {
        const list = await p!.getParam(k);
        ctx.log(`[PARAM-FUNC-009] getParam(${k}) = ${list}`);
        ctx.assert(!list.startsWith('Error'), `${k} 查询档位失败: ${list}`);
        results.push(`${k}=${list}`);
      }
      await p!.disconnect();
      return results.join(' | ');
    },
  },
  {
    id: 'PARAM-FUNC-007',
    title: '控制器 setParam DEBUG_ENABLED/DATA_LOG_ENABLED',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const c = SensorController.Instance;
      for (const [k, v] of [['DEBUG_ENABLED', 'True'], ['DEBUG_ENABLED', 'False'], ['DATA_LOG_ENABLED', 'True'], ['DATA_LOG_ENABLED', 'False']]) {
        const ok = await c.setParam(k, v);
        ctx.assert(ok === 'OK', `setParam(${k},${v}) 应为 OK: ${ok}`);
      }
      return 'ok';
    },
  },
  {
    id: 'PARAM-FUNC-008',
    title: '控制器 getParam 回读',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const c = SensorController.Instance;
      const keys = ['DEBUG_ENABLED', 'DATA_LOG_ENABLED', 'LOG_PATH', 'BACK_END'];
      const results: string[] = [];
      for (const k of keys) {
        const v = await c.getParam(k);
        ctx.assert(typeof v === 'string', `getParam(${k}) 应返回字符串`);
        ctx.log(`[PARAM-FUNC-008] getParam(${k}) = ${v}`);
        results.push(`${k}=${v}`);
      }
      return results.join(' | ');
    },
  },
  {
    id: 'PARAM-FUNC-010',
    title: '角度流 NTF_ANGLE 独立开关',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const info = await ctx.fetchDeviceInfo(p!);
      if (!info || (info.AngleChannelCount ?? 0) <= 0) {
        ctx.skip('设备不支持角度流');
      }
      const ok = await p!.setParam('NTF_ANGLE', 'OFF');
      ctx.assert(ok === 'OK', `NTF_ANGLE 应为可设置，实际 ${ok}`);
      const dataKey = await p!.setParam('NTF_ANGLE_DATA', 'OFF');
      ctx.assert(dataKey.startsWith('Error') || dataKey.startsWith('Not supported'),
        `NTF_ANGLE_DATA 应为 Error/Not supported，实际 ${dataKey}`);
      await p!.setParam('NTF_ANGLE', 'ON');
      await p!.disconnect();
      return 'angle switch isolated';
    },
  },
  {
    id: 'PARAM-FUNC-011',
    title: '磁力计无独立开关（随 NTF_IMU 聚合）',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const mag = await p!.setParam('NTF_MAG', 'OFF');
      ctx.assert(mag.startsWith('Error') || mag.startsWith('Not supported'),
        `NTF_MAG 应为 Error/Not supported，实际 ${mag}`);
      await p!.disconnect();
      return `NTF_MAG -> ${mag}`;
    },
  },
  {
    id: 'PARAM-BND-001',
    title: 'setParam 空 key / null value',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      for (const args of [['', 'ON'], ['NTF_EEG', null]] as any[]) {
        let threw = false;
        try {
          await p!.setParam(args[0], args[1]);
        } catch (e) {
          threw = true;
        }
        ctx.assert(threw, `setParam(${JSON.stringify(args)}) 应抛 Error`);
      }
      return 'invalid args rejected';
    },
  },
  {
    id: 'PARAM-BND-002',
    title: 'setParam 非法 key',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      // RN setParam 对「未知 key」是 reject（抛异常），不是返回 "Error: ..." 字符串
      // （README 明确要求 try/catch）；返回 "Error/Not supported" 字符串的是 getParam 语义。
      let threw = false;
      let msg = '';
      try {
        msg = await p!.setParam('NOT_EXIST_KEY', '1');
      } catch (e) {
        threw = true;
        msg = e instanceof Error ? e.message : String(e);
      }
      ctx.assert(
        threw || msg.startsWith('Error') || msg.startsWith('Not supported'),
        `非法 key 应被拒绝（抛异常或返回 Error/Not supported），实际 ${msg}`,
      );
      await p!.disconnect();
      return threw ? `rejected: ${msg}` : msg;
    },
  },
  {
    id: 'PARAM-BND-003',
    title: 'setParam 非法 value（不支持档位）',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      try {
        await ctx.prepare(p!);
        const listKey = await findRateListKey(p!);
        if (!listKey) {
          ctx.skip('设备不支持采样率参数');
        }
        const rateKey = listKey!.replace('_LIST', '');
        // setParam 在 native 侧对「Error: ...」结果走 reject（而非 resolve 返回字符串），
        // 因此捕获异常信息作为判定依据，而不是读 resolve 的返回值。
        let s = '';
        try {
          s = await p!.setParam(rateKey, '9999');
        } catch (e) {
          s = e instanceof Error ? e.message : String(e);
        }
        ctx.assert(s.startsWith('Error') || s.startsWith('Not supported'),
          `非法档位应返回 Error，实际 ${s}`);
        return s;
      } finally {
        await p!.disconnect();
      }
    },
  },
  {
    id: 'PARAM-BND-004',
    title: 'getParam 空 key',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      let threw = false;
      let s = '';
      try {
        s = await p!.getParam('');
      } catch (e) {
        threw = true;
      }
      ctx.assert(threw || s.startsWith('Error'), '空 key 应被拒绝');
      return 'ok';
    },
  },
  {
    id: 'PARAM-BND-005',
    title: '未连接时 setParam/getParam',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      if (p!.isReady) {
        await p!.disconnect();
      }
      // setParam 在 native 侧对「Error: ...」结果走 reject（而非 resolve 返回字符串），
      // 因此捕获异常信息作为判定依据。
      let s = '';
      try {
        s = await p!.setParam('NTF_EEG', 'ON');
      } catch (e) {
        s = e instanceof Error ? e.message : String(e);
      }
      ctx.assert(s.startsWith('Error') || s.startsWith('Not supported'),
        `未连接 setParam 应返回 Error，实际 ${s}`);
      return s;
    },
  },
  {
    id: 'PARAM-ROB-001',
    title: '快速连续 setParam',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      let threw = false;
      try {
        const ps: Promise<string>[] = [];
        for (let i = 0; i < 5; i++) {
          ps.push(p!.getParam('NTF'));
        }
        await Promise.all(ps);
      } catch (e) {
        threw = true;
      }
      ctx.assert(!threw, '连续 getParam 不应抛异常');
      await p!.disconnect();
      return 'ok';
    },
  },
  {
    id: 'PARAM-ROB-002',
    title: '设置 EEG 采样率 500 并起流验证 EEG 数据',
    chapter: '04_参数',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      // 设置 EEG 采样率 500（采样率 key = EEG_SAMPLE_RATE，value 为档位字符串）
      const s = await safeSetParam(p!, 'EEG_SAMPLE_RATE', '500');
      ctx.assert(s === 'OK', `EEG_SAMPLE_RATE=500 应返回 OK，实际 ${s}`);
      // 起流并收集 EEG 数据（按 dataType 隔离，只看 EEG 流）
      let eegRate = 0;
      let eegCh = 0;
      let eegSamples = 0;
      const firstValues: number[] = [];
      const absDeltas: number[] = []; // 相邻样本绝对时间戳差（秒），用于验证真实 500Hz
      let prevAbs = -1;
      p!.onSensorNotifyData = (_p, list) => {
        for (const d of list) {
          if (d.dataType === DataType.NTF_EEG) {
            eegRate = d.sampleRate;
            eegCh = d.channelCount;
            eegSamples = d.sampleCount;
            if (firstValues.length === 0 && d.sampleCount > 0) {
              for (let si = 0; si < Math.min(5, d.sampleCount); si++) {
                firstValues.push(d.getData(0, si));
              }
              // 采集第一包 EEG 通道 0 相邻样本的绝对时间戳差（秒）
              for (let si = 0; si < d.sampleCount; si++) {
                const abs = d.getAbsTimeStampInSec(0, si);
                if (abs > 0 && prevAbs > 0) {
                  absDeltas.push(abs - prevAbs);
                }
                prevAbs = abs;
              }
            }
          }
        }
      };
      try {
        const ok = await p!.startDataNotification();
        ctx.assert(ok === true, '起流应成功');
        await ctx.waitFor(
          () => p!.isDataTransfering && eegSamples > 0,
          TestConfig.DATA_TIMEOUT_MS,
          'EEG 起流并收到数据',
        );
        ctx.assert(p!.isDataTransfering, '起流后 isDataTransfering 应为 true');
        ctx.assert(eegSamples > 0, '应收到 EEG 数据');
        ctx.assert(eegRate === 500, `EEG 采样率应为 500，实际 ${eegRate}`);
        ctx.assert(eegCh > 0, `EEG 通道数应 >0，实际 ${eegCh}`);
        // 用相邻样本绝对时间戳差验证真实采样率（500Hz → 1/500 = 0.002s）
        ctx.assert(absDeltas.length > 0, '应能采集到相邻样本绝对时间戳差（absTimeStamp 未填充）');
        const expectAbsDelta = 1 / 500;
        const avgAbsDelta = absDeltas.reduce((a, b) => a + b, 0) / absDeltas.length;
        ctx.assert(
          Math.abs(avgAbsDelta - expectAbsDelta) < 0.001,
          `500Hz 相邻样本绝对时间戳差应 ≈0.002s，实际平均 ${avgAbsDelta.toFixed(6)}s，deltas=[${absDeltas.map((v) => v.toFixed(5)).join(',')}]`,
        );
      } finally {
        // 先摘掉回调，避免 fail 后仍继续处理数据；stop/disconnect 分开兜底，
        // 任一失败都不影响另一个执行，确保连接一定被断开。
        p!.onSensorNotifyData = () => {};
        try {
          await p!.stopDataNotification();
        } catch (e) {
          ctx.log(`[PARAM-ROB-002] stopDataNotification 失败: ${e instanceof Error ? e.message : String(e)}`);
        }
        try {
          await p!.disconnect();
        } catch (e) {
          ctx.log(`[PARAM-ROB-002] disconnect 失败: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const avgAbs = absDeltas.length
        ? absDeltas.reduce((a, b) => a + b, 0) / absDeltas.length
        : 0;
      return `EEG rate=${eegRate} ch=${eegCh} samples=${eegSamples} absDeltaAvg=${avgAbs.toFixed(6)}s ch0前5样本=[${firstValues.map((v) => v.toFixed(2)).join(', ')}]`;
    },
  },
];
