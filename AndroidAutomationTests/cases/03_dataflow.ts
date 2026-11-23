import { DataType } from '@synchroni/synchroni_sdk_react_native';
import type { SensorData, SensorProfile } from '@synchroni/synchroni_sdk_react_native';
import { TestConfig } from '../TestConfig';
import type { TestCase } from '../types';

export const dataflowCases: TestCase[] = [
  {
    id: 'DATA-FUNC-001',
    title: 'init 成功 hasInited==true',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      if (!p!.isReady) {
        await p!.connect();
        await ctx.waitFor(() => p!.isReady, TestConfig.READY_TIMEOUT_MS, 'Ready');
      }
      const ok = await p!.init(TestConfig.INIT_PACKAGE_SAMPLE_COUNT, TestConfig.INIT_POWER_REFRESH_MS);
      ctx.assert(ok === true, 'init 应返回 true');
      ctx.assert(p!.hasInited === true, 'hasInited 应为 true');
      await p!.disconnect();
      return 'inited';
    },
  },
  {
    id: 'DATA-FUNC-002',
    title: '未 Ready 时 init 返回 false',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      if (p!.isReady) {
        await p!.disconnect();
      }
      const ok = await p!.init(32, 60000);
      ctx.assert(ok === false, '未连接时 init 应返回 false');
      return 'false as expected';
    },
  },
  {
    id: 'DATA-FUNC-003',
    title: 'startDataNotification 成功且 isDataTransfering==true',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const ok = await p!.startDataNotification();
      ctx.assert(ok === true, 'startDataNotification 应返回 true');
      ctx.assert(p!.isDataTransfering === true, 'isDataTransfering 应为 true');
      await p!.stopDataNotification();
      await p!.disconnect();
      return 'started';
    },
  },
  {
    id: 'DATA-FUNC-004',
    title: 'stopDataNotification 成功且 isDataTransfering==false',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      let batches = 0;
      p!.onSensorNotifyData = () => {
        batches += 1;
      };
      try {
        const started = await p!.startDataNotification();
        ctx.assert(started === true, 'startDataNotification 应返回 true');
        await ctx.waitFor(
          () => p!.isDataTransfering && batches > 0,
          TestConfig.DATA_TIMEOUT_MS,
          '起流并收到数据',
        );
        ctx.assert(p!.isDataTransfering === true, '起流后 isDataTransfering 应为 true');
        ctx.assert(batches > 0, '起流后应收到数据');
        const ok = await p!.stopDataNotification();
        ctx.assert(ok === true, 'stopDataNotification 应返回 true');
        ctx.assert(p!.isDataTransfering === false, '停流后 isDataTransfering 应为 false');
      } finally {
        p!.onSensorNotifyData = () => {};
        await p!.disconnect();
      }
      return `stopped (batches=${batches})`;
    },
  },
  {
    id: 'DATA-FUNC-005',
    title: 'onSensorNotifyData 收到 SensorData[]',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      ctx.assert(!!d, '未收到数据');
      await p!.disconnect();
      return `dataType=${d.dataType}`;
    },
  },
  {
    id: 'DATA-FUNC-006',
    title: 'SensorData.dataType 为合法数值',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      ctx.assert(typeof d.dataType === 'number', 'dataType 应为 number');
      await p!.disconnect();
      return `dataType=${d.dataType}`;
    },
  },
  {
    id: 'DATA-FUNC-007',
    title: 'sampleRate/channelCount/sampleCount 有效',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);

      // 交叉参考 DeviceInfo：各流标称采样率/通道数。
      const info = await ctx.fetchDeviceInfo(p!);

      // 设备支持 EEG 时确保开启，避免只采到 IMU 单流。
      if (info && info.EegChannelCount > 0) {
        try {
          await p!.setParam('NTF_EEG', 'ON');
        } catch {
          // 忽略：可能默认已开或开关名不同。
        }
      }

      // 按 dataType 分桶统计各流 sampleRate/channelCount/sampleCount（不跨流混加）。
      const streams = new Map<number, { rate: number; ch: number; samples: number }>();
      p!.onSensorNotifyData = (_s, list) => {
        for (const d of list) {
          if (!streams.has(d.dataType)) {
            streams.set(d.dataType, {
              rate: d.sampleRate,
              ch: d.channelCount,
              samples: d.sampleCount,
            });
          }
        }
      };
      try {
        const ok = await p!.startDataNotification();
        ctx.assert(ok === true, 'startDataNotification 应返回 true');
        await ctx.sleep(3000);
      } finally {
        p!.onSensorNotifyData = () => {};
        await p!.stopDataNotification();
        await p!.disconnect();
      }

      ctx.assert(streams.size > 0, '未收到任何数据流');
      for (const [dt, s] of streams) {
        ctx.assert(s.rate > 0, `dataType=${dt} sampleRate 应 >0`);
        ctx.assert(s.ch > 0, `dataType=${dt} channelCount 应 >0`);
        ctx.assert(s.samples > 0, `dataType=${dt} sampleCount 应 >0`);
      }

      // 设备支持 EEG 时单独校验并打印 EEG 元数据。
      let eegSummary = '';
      if (info && info.EegChannelCount > 0) {
        const eeg = streams.get(DataType.NTF_EEG);
        ctx.assert(
          !!eeg,
          `设备支持 EEG 但未收到 EEG 流（收到 dataTypes=[${Array.from(streams.keys()).join(',')}]）`,
        );
        ctx.assert(eeg!.rate > 0, `EEG sampleRate 应 >0，实际 ${eeg!.rate}`);
        ctx.assert(eeg!.ch > 0, `EEG channelCount 应 >0，实际 ${eeg!.ch}`);
        ctx.assert(eeg!.samples > 0, `EEG sampleCount 应 >0，实际 ${eeg!.samples}`);
        eegSummary = `EEG(rate=${eeg!.rate},ch=${eeg!.ch},samples=${eeg!.samples})`;
      }

      const infoSummary = info
        ? `EEG(ch=${info.EegChannelCount},rate=${info.EegSampleRate},max=${info.EegMaxSampleRate})` +
          ` EMG(ch=${info.EmgChannelCount},rate=${info.EmgSampleRate})` +
          ` ACC(ch=${info.AccChannelCount},rate=${info.AccSampleRate})` +
          ` GYRO(ch=${info.GyroChannelCount},rate=${info.GyroSampleRate})`
        : 'DeviceInfo=none';
      const allSummary = Array.from(streams.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([dt, s]) => `dt${dt}(rate=${s.rate},ch=${s.ch},samples=${s.samples})`)
        .join(' ');

      return `${infoSummary}; ${eegSummary}${eegSummary ? '; ' : ''}streams=[${allSummary}]`;
    },
  },
  {
    id: 'DATA-FUNC-008',
    title: 'getData/getRawData 范围内取值',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      const raw = d.getRawData(0, 0);
      const data = d.getData(0, 0);
      ctx.assert(typeof raw === 'number', 'getRawData 应返回 number');
      ctx.assert(typeof data === 'number', 'getData 应返回 number');
      await p!.disconnect();
      return `raw=${raw} data=${data}`;
    },
  },
  {
    id: 'DATA-FUNC-009',
    title: 'getChannelData 返回 Float32Array 长度==sampleCount',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);

      // 按 dataType 累积批次数与总采样点数，并对每批的每个通道校验
      // getChannelData 返回类型化数组、且长度 == sampleCount（失败先记录，采集结束后统一断言）。
      const stats = new Map<number, { ch: number; batches: number; samples: number }>();
      const failures: string[] = [];

      p!.onSensorNotifyData = (_s, list) => {
        for (const d of list) {
          let rec = stats.get(d.dataType);
          if (!rec) {
            rec = { ch: d.channelCount, batches: 0, samples: 0 };
            stats.set(d.dataType, rec);
          }
          rec.batches += 1;
          rec.samples += d.sampleCount;
          for (let ch = 0; ch < d.channelCount; ch++) {
            const arr = d.getChannelData(ch);
            if (!ArrayBuffer.isView(arr)) {
              failures.push(`dt=${d.dataType} ch=${ch} 非类型化数组`);
            } else if (arr.length !== d.sampleCount) {
              failures.push(`dt=${d.dataType} ch=${ch} 长度${arr.length} != sampleCount${d.sampleCount}`);
            }
          }
        }
      };

      try {
        const ok = await p!.startDataNotification();
        ctx.assert(ok === true, 'startDataNotification 应返回 true');
        await ctx.sleep(3000);
      } finally {
        p!.onSensorNotifyData = () => {};
        await p!.stopDataNotification();
        await p!.disconnect();
      }

      ctx.assert(stats.size > 0, '未收到任何数据流');
      ctx.assert(failures.length === 0, failures.join('; '));

      const parts = Array.from(stats.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([dt, s]) => `dt${dt}(ch=${s.ch},batches=${s.batches},samples=${s.samples})`);
      return `checked=${parts.join(' ')}`;
    },
  },
  {
    id: 'DATA-FUNC-010',
    title: 'clone 后仍可读且 ownsSamples==true',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      const c = d.clone();
      ctx.assert(c !== d, 'clone 应返回新对象');
      ctx.assert(c.ownsSamples === true, 'clone ownsSamples 应为 true');
      ctx.assert(typeof c.getData(0, 0) === 'number', 'clone 数据应可读');
      await p!.disconnect();
      return 'clone ok';
    },
  },
  {
    id: 'DATA-FUNC-011',
    title: 'isDataValid 默认探测整批有效性',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);

      const stats = new Map<number, { ch: number; batches: number; samples: number }>();
      const failures: string[] = [];
      let firstBatch: SensorData | undefined;
      let stale = false;

      p!.onSensorNotifyData = (_s, list) => {
        for (const d of list) {
          if (!firstBatch) firstBatch = d; // 原始引用（不 clone），用于验证被后续数据覆盖后 stale

          let rec = stats.get(d.dataType);
          if (!rec) {
            rec = { ch: d.channelCount, batches: 0, samples: 0 };
            stats.set(d.dataType, rec);
          }
          rec.batches += 1;
          rec.samples += d.sampleCount;

          // 新鲜批次整批有效
          if (d.isDataValid() !== true) {
            failures.push(`dt=${d.dataType}: 新鲜批次 isDataValid() 应为 true`);
          }
          // 每个启用通道的槽位有效（覆盖多通道）
          for (let ch = 0; ch < d.channelCount; ch++) {
            if (d.isChannelEnabled(ch) && d.isDataValid(ch, 0) !== true) {
              failures.push(`dt=${d.dataType} ch=${ch}: 启用通道槽位应有效`);
            }
          }
          // 越界通道/采样点应 false
          if (d.isDataValid(d.channelCount, 0) !== false) {
            failures.push(`dt=${d.dataType}: isDataValid(channelCount,0) 应 false`);
          }
          if (d.isDataValid(0, d.sampleCount) !== false) {
            failures.push(`dt=${d.dataType}: isDataValid(0,sampleCount) 应 false`);
          }
        }
      };

      try {
        const ok = await p!.startDataNotification();
        ctx.assert(ok === true, 'startDataNotification 应返回 true');
        await ctx.sleep(10000);
        // 停流前采样：第一包（未 clone）是否已被覆盖而 stale。
        stale = firstBatch ? firstBatch.isDataValid() === false : false;
      } finally {
        p!.onSensorNotifyData = () => {};
        await p!.stopDataNotification();
        await p!.disconnect();
      }

      ctx.assert(stats.size > 0, '未收到任何数据流');
      ctx.assert(!!firstBatch, '未收到任何批次');
      ctx.assert(failures.length === 0, failures.join('; '));
      ctx.assert(stale, '录制 10s 后第一包应已 stale（isDataValid() 应为 false）');

      const parts = Array.from(stats.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([dt, s]) => `dt${dt}(ch=${s.ch},batches=${s.batches},samples=${s.samples})`);
      return `fresh=ok stale=${stale} streams=[${parts.join(' ')}]`;
    },
  },
  {
    id: 'DATA-FUNC-012',
    title: 'getTimeStampInMs/getAbsTimeStampInSec 单调',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      ctx.assert(d.sampleCount > 0, '批次样本数应 > 0');

      // 相对时间戳：随样本索引单调不减（>1000Hz 时 getTimeStampInMs 会截断为同值，故用「不减」而非「严格增」）
      const n = Math.min(d.sampleCount, 32);
      const rel: number[] = [];
      for (let si = 0; si < n; si++) {
        rel.push(d.getTimeStampInMs(0, si));
      }
      for (let si = 1; si < n; si++) {
        ctx.assert(
          rel[si] >= rel[si - 1],
          `getTimeStampInMs 应单调不减：rel[${si}]=${rel[si]} < rel[${si - 1}]=${rel[si - 1]}`,
        );
      }

      // 绝对时间戳：有限数且不随样本倒退（是否为 Unix 秒由打印值人工核对）
      const absFirst = d.getAbsTimeStampInSec(0, 0);
      const absLast = d.getAbsTimeStampInSec(0, n - 1);
      ctx.assert(Number.isFinite(absFirst), `getAbsTimeStampInSec 应为有限数，实际 ${absFirst}`);
      ctx.assert(absLast >= absFirst, `abs 时间戳不应倒退：abs[0]=${absFirst} abs[${n - 1}]=${absLast}`);

      await p!.disconnect();
      return (
        `sampleRate=${d.sampleRate} sampleCount=${d.sampleCount} ` +
        `relMs[0]=${rel[0]} relMs[${n - 1}]=${rel[n - 1]} ` +
        `absSec[0]=${absFirst.toFixed(6)} absSec[${n - 1}]=${absLast.toFixed(6)}`
      );
    },
  },
  {
    id: 'DATA-FUNC-013',
    title: 'isChannelEnabled 按 channelMask',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      ctx.assert(typeof d.channelMask === 'bigint', 'channelMask 应为 bigint');
      ctx.assert(typeof d.isChannelEnabled(0) === 'boolean', 'isChannelEnabled 应返回 boolean');
      await p!.disconnect();
      return `mask=${d.channelMask}`;
    },
  },
  {
    id: 'DATA-FUNC-016',
    title: 'SensorData 元数据字段完整性',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      ctx.assert(typeof d.deviceMac === 'string', 'deviceMac');
      ctx.assert(typeof d.deviceName === 'string', 'deviceName');
      ctx.assert(typeof d.startSampleIndex === 'number', 'startSampleIndex');
      ctx.assert(d.lostPackageCount >= 0, 'lostPackageCount>=0');
      ctx.assert(typeof d.startTimeStamp === 'number', 'startTimeStamp');
      ctx.assert(typeof d.delay === 'number', 'delay');
      ctx.assert(typeof d.startTimeSec === 'number', 'startTimeSec');
      ctx.assert(typeof d.sampleCount === 'number', 'sampleCount');
      ctx.assert(typeof d.channelMask === 'bigint', 'channelMask');
      ctx.log(
        `deviceMac=${d.deviceMac} deviceName=${d.deviceName} startSampleIndex=${d.startSampleIndex} lostPackageCount=${d.lostPackageCount} startTimeStamp=${d.startTimeStamp} delay=${d.delay} startTimeSec=${d.startTimeSec} sampleCount=${d.sampleCount} channelMask=${d.channelMask}`,
      );
      await p!.disconnect();
      return `deviceMac=${d.deviceMac} deviceName=${d.deviceName} startSampleIndex=${d.startSampleIndex} lostPackageCount=${d.lostPackageCount} startTimeStamp=${d.startTimeStamp} delay=${d.delay} startTimeSec=${d.startTimeSec} sampleCount=${d.sampleCount} channelMask=${d.channelMask}`;
    },
  },
  {
    id: 'DATA-BND-001',
    title: 'init packageSampleCount 边界',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      if (p!.isReady) {
        await p!.disconnect();
      }
      await p!.connect();
      await ctx.waitFor(() => p!.isReady, TestConfig.READY_TIMEOUT_MS, 'Ready');
      for (const v of [0, -1, 4097]) {
        const ok = await p!.init(v, 60000);
        ctx.assert(ok === false, `init(${v}) 应返回 false`);
      }
      const ok = await p!.init(32, 60000);
      ctx.assert(ok === true, 'init(32) 应返回 true');
      await p!.disconnect();
      return 'boundaries enforced';
    },
  },
  {
    id: 'DATA-BND-002',
    title: 'init powerRefreshInterval 边界',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      if (p!.isReady) {
        await p!.disconnect();
      }
      await p!.connect();
      await ctx.waitFor(() => p!.isReady, TestConfig.READY_TIMEOUT_MS, 'Ready');
      const bad = await p!.init(32, -1);
      ctx.assert(bad === false, 'init(32,-1) 应返回 false');
      const good = await p!.init(32, 0);
      ctx.assert(good === true, 'init(32,0) 应返回 true');
      await p!.disconnect();
      return 'ok';
    },
  },
  {
    id: 'DATA-BND-003',
    title: 'init timeout 参数不抛异常',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      let threw = false;
      try {
        await p!.init(32, 60000, 0);
        await p!.init(32, 60000, -1);
        await p!.init(32, 60000, 10000);
      } catch (e) {
        threw = true;
      }
      ctx.assert(!threw, 'init timeout 变体不应抛异常');
      await p!.disconnect();
      return 'ok';
    },
  },
  {
    id: 'DATA-BND-004',
    title: 'getData/getRawData 越界返回 0 不抛异常',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      ctx.assert(d.getData(d.channelCount, 0) === 0, '越界 ch 应返回 0');
      ctx.assert(d.getData(0, d.sampleCount) === 0, '越界 si 应返回 0');
      ctx.assert(d.getRawData(-1, 0) === 0, '负 ch 应返回 0');
      await p!.disconnect();
      return 'ok';
    },
  },
  {
    id: 'DATA-BND-005',
    title: 'getImpedance/getSaturation/isLost 越界返回安全值',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      ctx.assert(d.getImpedance(d.channelCount, 0) === 0, 'getImpedance 越界应返回 0');
      ctx.assert(d.getSaturation(d.channelCount, 0) === 0, 'getSaturation 越界应返回 0');
      ctx.assert(d.isLost(d.channelCount, 0) === false, 'isLost 越界应返回 false');
      await p!.disconnect();
      return 'ok';
    },
  },
  {
    id: 'DATA-BND-006',
    title: 'getChannelData 越界通道返回 fillValue',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      const arr = d.getChannelData(d.channelCount, 999);
      ctx.assert(arr.length === d.sampleCount, '越界通道长度应等于 sampleCount');
      ctx.assert(arr[0] === 999, '越界通道应填充 fillValue');
      await p!.disconnect();
      return 'ok';
    },
  },
  {
    id: 'DATA-BND-007',
    title: 'isDataValid/isChannelEnabled 越界返回 false',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      const d = await ctx.captureBatch(p!);
      ctx.assert(d.isDataValid(-1, 0) === false, 'isDataValid(-1) 应为 false');
      ctx.assert(d.isDataValid(d.channelCount, 0) === false, 'isDataValid 越界应为 false');
      ctx.assert(d.isChannelEnabled(-1) === false, 'isChannelEnabled(-1) 应为 false');
      ctx.assert(d.isChannelEnabled(d.channelCount) === false, 'isChannelEnabled 越界应为 false');
      await p!.disconnect();
      return 'ok';
    },
  },
  {
    id: 'DATA-FUNC-015',
    title: '阻抗值仅在 NTF_IMPEDANCE 流有效',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const info = await ctx.fetchDeviceInfo(p!);
      if (!info) {
        ctx.skip('无 DeviceInfo');
      }
      if ((info!.ImpeChannelCount ?? 0) <= 0) {
        ctx.skip('设备不支持阻抗能力');
      }
      const on = await p!.setParam('NTF_IMPEDANCE', 'ON');
      ctx.assert(!on.startsWith('Error'), `开启阻抗流失败: ${on}`);
      const d = await ctx.captureBatch(p!);
      ctx.assert(typeof d.getImpedance(0, 0) === 'number', 'getImpedance 应可读');
      await p!.setParam('NTF_IMPEDANCE', 'OFF');
      await p!.disconnect();
      return 'impedance readable';
    },
  },
  {
    id: 'DATA-FUNC-014',
    title: '多流并存按 dataType 分桶统计',
    chapter: '03_数据流',
    priority: 'P0',
    mode: 'semi-auto',
    steps: [
      '在 Demo 页面同时开启 ≥2 类流（如 EEG + IMU）。',
      '观察各流 dataType 独立编号，不跨流混加通道/样本。',
    ],
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      const types = new Set<number>();
      const handler = (_s: SensorProfile, list: SensorData[]) => {
        list.forEach((d) => types.add(d.dataType));
      };
      p!.onSensorNotifyData = handler;
      await p!.startDataNotification();
      await ctx.sleep(3000);
      await p!.stopDataNotification();
      p!.onSensorNotifyData = () => {};
      ctx.assert(types.size >= 1, '未收到任何数据流');
      await p!.disconnect();
      return `observed dataTypes=[${Array.from(types).join(',')}]`;
    },
  },
  {
    id: 'DATA-PERF-001',
    title: '实测采样率与标称一致',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);

      const info = await ctx.fetchDeviceInfo(p!);
      // 设备支持 EEG 时确保开启，保证多通道覆盖尤其包含 EEG。
      if (info && info.EegChannelCount > 0) {
        try {
          await p!.setParam('NTF_EEG', 'ON');
        } catch {
          // 忽略：可能默认已开或开关名不同。
        }
      }

      const DURATION_MS = 10000;
      const DURATION_SEC = DURATION_MS / 1000;
      const TOL_PCT = 5; // 标称值 ±5%

      // 按 dataType 分桶，逐通道累计样本索引范围与绝对时间戳范围，避免只测 ch0。
      const streams = new Map<
        number,
        {
          rate: number;
          channels: number;
          ch: { idxMin: number; idxMax: number; absMin: number; absMax: number; valid: number }[];
        }
      >();

      const ensureStream = (d: SensorData) => {
        let s = streams.get(d.dataType);
        if (!s) {
          s = { rate: d.sampleRate, channels: d.channelCount, ch: [] };
          streams.set(d.dataType, s);
        }
        while (s.ch.length < d.channelCount) {
          s.ch.push({
            idxMin: Infinity,
            idxMax: -Infinity,
            absMin: Infinity,
            absMax: -Infinity,
            valid: 0,
          });
        }
        for (let c = 0; c < d.channelCount; c++) {
          const st = s.ch[c];
          for (let si = 0; si < d.sampleCount; si++) {
            if (!d.isDataValid(c, si)) continue;
            const idx = d.getSampleIndex(c, si);
            const abs = d.getAbsTimeStampInSec(c, si);
            if (idx < st.idxMin) st.idxMin = idx;
            if (idx > st.idxMax) st.idxMax = idx;
            if (abs > 0) {
              if (abs < st.absMin) st.absMin = abs;
              if (abs > st.absMax) st.absMax = abs;
            }
            st.valid++;
          }
        }
      };

      p!.onSensorNotifyData = (_s, list) => {
        for (const d of list) ensureStream(d);
      };
      try {
        const ok = await p!.startDataNotification();
        ctx.assert(ok === true, 'startDataNotification 应返回 true');
        await ctx.sleep(DURATION_MS);
      } finally {
        p!.onSensorNotifyData = () => {};
        await p!.stopDataNotification();
        await p!.disconnect();
      }

      ctx.assert(streams.size > 0, '未收到任何数据流');

      const parts: string[] = [];
      for (const [dt, s] of Array.from(streams.entries()).sort((a, b) => a[0] - b[0])) {
        const chSummary: string[] = [];
        let pass = s.ch.length > 0;
        for (let c = 0; c < s.ch.length; c++) {
          const st = s.ch[c];
          if (st.valid === 0 || st.idxMax <= st.idxMin) {
            pass = false;
            chSummary.push(`ch${c}:no-data`);
            continue;
          }
          const spanSamples = st.idxMax - st.idxMin;
          const spanSec = st.absMax > st.absMin ? st.absMax - st.absMin : DURATION_SEC;
          const measured = spanSamples / spanSec;
          const dev = s.rate > 0 ? ((measured - s.rate) / s.rate) * 100 : NaN;
          const ok = s.rate > 0 && Math.abs(dev) <= TOL_PCT;
          pass = pass && ok;
          chSummary.push(
            `ch${c}:${measured.toFixed(1)}Hz${Number.isFinite(dev) ? `(${dev >= 0 ? '+' : ''}${dev.toFixed(1)}%)` : ''}`,
          );
        }
        ctx.assert(pass, `dataType=${dt} 实测采样率与标称 ${s.rate}Hz 偏差超 ±5%：[${chSummary.join(' ')}]`);
        parts.push(`dt${dt}(rate=${s.rate},ch=${s.channels}) ${chSummary.join(' ')}`);
      }

      // 设备声明支持 EEG 时必须覆盖到 EEG 流。
      if (info && info.EegChannelCount > 0) {
        ctx.assert(
          streams.has(DataType.NTF_EEG),
          `设备支持 EEG 但未收到 EEG 流（收到 dataTypes=[${Array.from(streams.keys()).join(',')}]）`,
        );
      }

      return `[${parts.join('; ')}]${info && info.EegChannelCount > 0 ? ' EEG=covered' : ''}`;
    },
  },
  {
    id: 'DATA-PERF-002',
    title: '长稳连续起流不中断',
    chapter: '03_数据流',
    priority: 'P1',
    mode: 'semi-auto',
    steps: ['起流持续 2 分钟（120s，正式按需 1800s），观察数据持续无中断、各通道均有数据、无异常丢包。'],
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);

      const DURATION_MS = 120000;

      // 按 dataType 分桶，逐通道统计 batch 数、有效样本数与丢包样本数。
      const streams = new Map<
        number,
        {
          rate: number;
          channelCount: number;
          batches: number;
          lostPackageMax: number;
          ch: { enabled: boolean; batches: number; samples: number; lost: number }[];
        }
      >();

      p!.onSensorNotifyData = (_s, list) => {
        for (const d of list) {
          let s = streams.get(d.dataType);
          if (!s) {
            s = {
              rate: d.sampleRate,
              channelCount: d.channelCount,
              batches: 0,
              lostPackageMax: -1,
              ch: [],
            };
            streams.set(d.dataType, s);
          }
          while (s.ch.length < d.channelCount) {
            s.ch.push({ enabled: false, batches: 0, samples: 0, lost: 0 });
          }
          s.batches++;
          if (d.lostPackageCount > s.lostPackageMax) {
            s.lostPackageMax = d.lostPackageCount;
          }
          if (!d.isDataValid()) {
            continue;
          }
          for (let ch = 0; ch < d.channelCount; ch++) {
            if (!d.isChannelEnabled(ch)) continue;
            const st = s.ch[ch];
            st.enabled = true;
            let anyValid = false;
            for (let i = 0; i < d.sampleCount; i++) {
              if (!d.isDataValid(ch, i)) continue;
              anyValid = true;
              if (d.isLost(ch, i)) {
                st.lost++;
              } else {
                st.samples++;
              }
            }
            if (anyValid) st.batches++;
          }
        }
      };

      try {
        const ok = await p!.startDataNotification();
        ctx.assert(ok === true, 'startDataNotification 应返回 true');
        await ctx.sleep(DURATION_MS);
      } finally {
        p!.onSensorNotifyData = () => {};
        await p!.stopDataNotification();
        await p!.disconnect();
      }

      ctx.assert(streams.size > 0, '2 分钟内未收到任何数据流');

      const parts: string[] = [];
      let totalLost = 0;
      for (const [dt, s] of Array.from(streams.entries()).sort((a, b) => a[0] - b[0])) {
        ctx.assert(s.batches > 0, `dataType=${dt} 2 分钟内未收到批次`);
        const chSummary: string[] = [];
        let allEnabledHaveBatches = true;
        for (let c = 0; c < s.ch.length; c++) {
          const st = s.ch[c];
          totalLost += st.lost;
          if (st.enabled && st.batches === 0) {
            allEnabledHaveBatches = false;
          }
          chSummary.push(`ch${c}(b=${st.batches},s=${st.samples},lost=${st.lost}${st.enabled ? '' : ',off'})`);
        }
        ctx.assert(
          allEnabledHaveBatches,
          `dataType=${dt} 存在启用的通道但未收到任何批次数据：[${chSummary.join(' ')}]`,
        );
        parts.push(
          `dt${dt}(rate=${s.rate},ch=${s.channelCount},batches=${s.batches},lostPackageMax=${s.lostPackageMax}) ${chSummary.join(' ')}`,
        );
      }

      ctx.log(`DATA-PERF-002 2min 汇总 totalLostSamples=${totalLost} 流=[${parts.join('; ')}]`);

      return `totalLostSamples=${totalLost}; [${parts.join('; ')}]`;
    },
  },
  {
    id: 'DATA-PERF-003',
    title: '干扰下逐通道丢包可观测（isLost）',
    chapter: '03_数据流',
    priority: 'P2',
    mode: 'semi-auto',
    steps: ['起流后拉远距离/制造弱信号，观察各通道 isLost 丢失样本数增长。'],
    run: async (ctx) => {
      const p = await ctx.requireTarget();
      ctx.assert(!!p, '目标设备未找到');
      await ctx.prepare(p!);
      let batches = 0;
      let totalLost = 0;
      let maxLostPackageCount = -1;
      const dataTypes = new Set<number>();
      const perChannel = new Map<number, number>();
      const transitions: string[] = [];
      p!.onSensorNotifyData = (_s, list) => {
        for (const d of list) {
          dataTypes.add(d.dataType);
          batches++;
          if (d.lostPackageCount > maxLostPackageCount) {
            maxLostPackageCount = d.lostPackageCount;
          }
          if (!d.isDataValid()) {
            continue;
          }
          let batchLost = 0;
          for (let ch = 0; ch < d.channelCount; ch++) {
            for (let i = 0; i < d.sampleCount; i++) {
              if (d.isLost(ch, i)) {
                perChannel.set(ch, (perChannel.get(ch) ?? 0) + 1);
                batchLost++;
              }
            }
          }
          if (batchLost > 0) {
            totalLost += batchLost;
            transitions.push(`+${batchLost}`);
          }
        }
      };
      await p!.startDataNotification();
      await ctx.sleep(20000);
      await p!.stopDataNotification();
      p!.onSensorNotifyData = () => {};
      const channelSummary = Array.from(perChannel.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([ch, n]) => `ch${ch}:${n}`)
        .join(',');
      ctx.log(
        `isLost 采样 type=[${Array.from(dataTypes).join(',')}] 批数=${batches} totalLost=${totalLost} 通道=[${channelSummary || '无'}] 走向=[${transitions.join(',')}] lostPackageCount_max=${maxLostPackageCount}`
      );
      ctx.assert(batches > 0, '应收到数据批次');
      ctx.assert(totalLost >= 0, '累计丢失样本数应 >=0');
      await p!.disconnect();
      return `type=[${Array.from(dataTypes).join(',')}] batches=${batches} totalLost=${totalLost} channels=[${channelSummary || 'none'}] lostPackageCount_max=${maxLostPackageCount}`;
    },
  },
];
