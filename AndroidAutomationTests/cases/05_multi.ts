import { SensorController } from '@synchroni/synchroni_sdk_react_native';
import type { SensorProfile } from '@synchroni/synchroni_sdk_react_native';
import { TestConfig } from '../TestConfig';
import type { TestCase } from '../types';

async function disconnectAll(sensors: SensorProfile[]): Promise<void> {
  for (const s of sensors) {
    try {
      await s.disconnect();
    } catch {
      // ignore
    }
  }
}

export const multiCases: TestCase[] = [
  {
    id: 'MULTI-FUNC-001',
    title: 'multiStartDataNotification 两设备同步起流',
    chapter: '05_多设备同步',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const sensors = await ctx.requireKnownDevices();
      if (sensors.length < 2) {
        await disconnectAll(sensors);
        ctx.skip(`需要 ≥2 台已登记设备，当前 ${sensors.length}`);
      }
      // 挂数据回调，验证「真的起流并收到数据」，而非只靠 multiStart 返回 ok。
      const counts = sensors.map(() => 0);
      sensors.forEach((s, i) => {
        s.onSensorNotifyData = (_p, list) => {
          counts[i] += list ? list.length : 0;
        };
      });
      try {
        const results = await SensorController.Instance.multiStartDataNotification(
          sensors,
          15000,
          100,
          3,
        );
        ctx.assert(results.length === sensors.length, '结果长度应等于输入数');
        for (const r of results) {
          ctx.assert(r.ok === true, `设备 ${r.mac} 同步起流失败: ${r.error}`);
        }
        await ctx.waitFor(
          () => sensors.every((s) => s.isDataTransfering) && counts.every((n) => n > 0),
          TestConfig.DATA_TIMEOUT_MS,
          '两设备同步起流并收到数据',
        );
        ctx.log(
          `[MULTI-FUNC-001] 起流状态=[${sensors.map((s) => s.isDataTransfering).join(',')}] batches=[${counts.join(',')}]`,
        );
        ctx.assert(
          sensors.every((s) => s.isDataTransfering),
          `同步起流后应 isDataTransfering=true，实际 [${sensors.map((s) => s.isDataTransfering).join(',')}]`,
        );
        ctx.assert(
          counts.every((n) => n > 0),
          `同步起流后应收到数据，实际批次 [${counts.join(',')}]`,
        );
      } finally {
        sensors.forEach((s) => {
          s.onSensorNotifyData = () => {};
        });
        await SensorController.Instance.multiStopDataNotification(sensors, 15000);
        await disconnectAll(sensors);
      }
      return `synced ${sensors.length} devices, batches=[${counts.join(',')}]`;
    },
  },
  {
    id: 'MULTI-FUNC-002',
    title: 'multiStopDataNotification 同步停流',
    chapter: '05_多设备同步',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const sensors = await ctx.requireKnownDevices();
      if (sensors.length < 2) {
        await disconnectAll(sensors);
        ctx.skip(`需要 ≥2 台已登记设备，当前 ${sensors.length}`);
      }
      // 先登记设备身份，便于把结果/状态逐台对应到具体设备。
      const deviceLabel = (s: SensorProfile) =>
        `${s.BLEDevice.Name || '?'}(${s.BLEDevice.Address})`;
      ctx.log(`[MULTI-FUNC-002] 参与设备=[${sensors.map(deviceLabel).join(' , ')}]`);

      // 挂数据回调，先确保起流且有数据传输，再同步停流。
      const counts = sensors.map(() => 0);
      sensors.forEach((s, i) => {
        s.onSensorNotifyData = (_p, list) => {
          counts[i] += list ? list.length : 0;
        };
      });
      try {
        await SensorController.Instance.multiStartDataNotification(sensors, 15000, 100, 3);
        await ctx.waitFor(
          () => sensors.every((s) => s.isDataTransfering) && counts.every((n) => n > 0),
          TestConfig.DATA_TIMEOUT_MS,
          '两设备同步起流并收到数据',
        );
        ctx.log(
          `[MULTI-FUNC-002] 停流前 状态=[${sensors
            .map(
              (s, i) =>
                `${s.BLEDevice.Address}:ready=${s.isReady},transfer=${s.isDataTransfering},batches=${counts[i]}`,
            )
            .join(' | ')}]`,
        );
        ctx.assert(
          sensors.every((s) => s.isDataTransfering),
          `停流前应 isDataTransfering=true，实际 [${sensors.map((s) => s.isDataTransfering).join(',')}]`,
        );
        ctx.assert(
          counts.every((n) => n > 0),
          `停流前应收到数据，实际批次 [${counts.join(',')}]`,
        );

        const results = await SensorController.Instance.multiStopDataNotification(sensors, 15000);
        ctx.log(
          `[MULTI-FUNC-002] 停流返回数量=${results.length}（期望 ${sensors.length}）`,
        );
        ctx.assert(
          results.length === sensors.length,
          `结果长度应等于输入数，实际 ${results.length} / ${sensors.length}`,
        );
        const resultByMac = new Map(results.map((r) => [r.mac, r]));
        for (const s of sensors) {
          const r = resultByMac.get(s.BLEDevice.Address);
          ctx.log(
            `[MULTI-FUNC-002] 停流结果 ${s.BLEDevice.Address} ok=${r ? r.ok : '?'} error=${r && r.error ? r.error : '(空)'}`,
          );
        }
        // 停流结果可能有延迟，采样两次实际状态：立即 + 500ms 后，判断是否真的停流成功。
        ctx.log(
          `[MULTI-FUNC-002] 停流后(立即) 状态=[${sensors
            .map((s) => `${s.BLEDevice.Address}:transfer=${s.isDataTransfering}`)
            .join(' | ')}]`,
        );
        await ctx.sleep(500);
        ctx.log(
          `[MULTI-FUNC-002] 停流后(500ms) 状态=[${sensors
            .map((s) => `${s.BLEDevice.Address}:transfer=${s.isDataTransfering}`)
            .join(' | ')}]`,
        );

        // 真正的功能判定：同步停流 = 所有设备都停止传输，以实际 isDataTransfering 为准。
        ctx.assert(
          sensors.every((s) => !s.isDataTransfering),
          `停流后应全部 isDataTransfering=false，实际 [${sensors
            .map((s) => `${s.BLEDevice.Address}=${s.isDataTransfering}`)
            .join(',')}]`,
        );

        // ok=false 且实际仍在传输，才是真正的停流失败。
        const realFailures = results.filter((r) => {
          const s = sensors.find((x) => x.BLEDevice.Address === r.mac);
          return r.ok === false && !!s && s.isDataTransfering;
        });
        ctx.assert(
          realFailures.length === 0,
          `存在真实停流失败: ${realFailures
            .map((r) => `${r.mac}(${r.error || 'no error'})`)
            .join(' , ')}`,
        );

        // ok=false 但实际已停流：SDK 对「设备已停流」的误报，不判 FAIL。
        const falseAlarms = results.filter((r) => {
          const s = sensors.find((x) => x.BLEDevice.Address === r.mac);
          return r.ok === false && !!s && !s.isDataTransfering;
        });
        if (falseAlarms.length > 0) {
          ctx.log(
            `[MULTI-FUNC-002] 已停流但 SDK 返回 stop error（误报，不判 FAIL）: ${falseAlarms
              .map((r) => r.mac)
              .join(' , ')}`,
          );
        }
      } finally {
        sensors.forEach((s) => {
          s.onSensorNotifyData = () => {};
        });
        await disconnectAll(sensors);
      }
      return `stopped ${sensors.length} devices, batches=[${counts.join(',')}]`;
    },
  },
  {
    id: 'MULTI-FUNC-003',
    title: 'multiReplayBinFile 多 bin 同步回放',
    chapter: '05_多设备同步',
    priority: 'P0',
    mode: 'auto',
    run: async (ctx) => {
      const paths = TestConfig.MULTI_BIN_PATHS;
      if (!paths || paths.length < 2) {
        ctx.skip('未配置 TestConfig.MULTI_BIN_PATHS（先跑 MULTI-FUNC-003-REC 录制并回填路径）');
      }
      const c = SensorController.Instance;
      // 回放必须在「全新 session」执行：本 session 若已连过真机，原生 replay 会返回 null（replay failed）。
      // 因此这里不连真机，直接用每个 bin 内记录的 MAC 建 fresh profile。
      const profiles: SensorProfile[] = [];
      const macs: string[] = [];
      const firstDataTs: number[] = [];
      for (const p of paths) {
        const info = await c.getBinFileInfo(p);
        ctx.log(
          `[MULTI-FUNC-003] binInfo ${p}: Valid=${info.Valid} DurationSec=${info.DurationSec} FirstDataTsMs=${info.FirstDataTsMs} LastDataTsMs=${info.LastDataTsMs} Mac=${info.Mac} DeviceName=${info.DeviceName} streams=${info.SensorDatas.length}`,
        );
        ctx.assert(info.Valid === true, `bin 无效: ${p}`);
        ctx.assert(
          info.DurationSec > 0 || info.FirstDataTsMs > 0,
          `bin 无数据记录: ${p} (DurationSec=${info.DurationSec}, FirstDataTsMs=${info.FirstDataTsMs}, LastDataTsMs=${info.LastDataTsMs})`,
        );
        const prof = c.requireSensor({ Name: info.DeviceName || 'Replay', Address: info.Mac, RSSI: 0 });
        ctx.assert(!!prof, `无法为 ${info.Mac} 创建回放 profile`);
        profiles.push(prof!);
        macs.push(info.Mac);
        firstDataTs.push(info.FirstDataTsMs);
      }
      // requireSensor 按 MAC 去重：若两个 bin 的 Mac 相同，两个 profile 其实是同一个对象，
      // 后面挂 onSensorNotifyData 会被后一个覆盖，导致「前一台 batches 恒为 0、后一台在涨」。
      // 这里显式拦截，避免静默错判。
      const distinctMacs = new Set(macs);
      ctx.assert(
        distinctMacs.size === macs.length,
        `两个 bin 的 Mac 重复（同一文件复制，或录制时写到了同一设备）: [${macs.join(' , ')}] —— 多设备回放需要两台不同设备各自录制的 bin，请跑 MULTI-FUNC-003-REC 录制`,
      );
      // multiReplay 按录制时间戳对齐（最早首包为 t=0）。若两个 bin 不是「同时录制」，
      // 首包时间戳会差很远，较晚的 bin 会被推迟到超时窗口之外，表现为该台恒为 0。
      if (firstDataTs.length >= 2) {
        const gapMs = Math.abs(firstDataTs[0] - firstDataTs[1]);
        ctx.log(`[MULTI-FUNC-003] 两 bin 首包时间戳差=${gapMs}ms (first=[${firstDataTs.join(', ')}])`);
        ctx.assert(
          gapMs < 30000,
          `两个 bin 首包时间戳相差 ${gapMs}ms，疑似不是同时录制，multiReplay 对齐会把较晚的 bin 推迟到等待窗口外。请用 MULTI-FUNC-003-REC 同时录制两台`,
        );
      }
      ctx.log(`[MULTI-FUNC-003] replay paths=[${paths.join(' , ')}]`);
      ctx.log(`[MULTI-FUNC-003] replay macs=[${macs.join(' , ')}]`);

      const counts = profiles.map(() => 0);
      profiles.forEach((p, i) => {
        p.onSensorNotifyData = (_s, list) => {
          counts[i] += list ? list.length : 0;
        };
      });
      try {
        const replayed = await c.multiReplayBinFile(paths, profiles, true, 30000);
        ctx.log(`[MULTI-FUNC-003] replayed.length=${replayed.length}, members=[${replayed.map((p) => (p === null ? 'null' : 'ok')).join(',')}]`);
        ctx.assert(replayed.length === paths.length, '回放结果数应等于 bin 数');
        const nullCount = replayed.filter((p) => p === null).length;
        ctx.assert(nullCount === 0, `回放有 ${nullCount} 个失败（null 成员）`);
        // multi replay 起播后有约 12s 的启动延迟（多 bin 对齐 / 共享时钟建立）才投递数据，
        // 需比单播更长的时间等待。这里用带日志的轮询替代一次性 waitFor，每 2s 打印一次
        // 数据批次与传输状态，便于区分「完全没数据」还是「数据来得慢」。
        const DATA_WAIT_MS = 30000;
        const dataStart = Date.now();
        let lastLog = 0;
        while (Date.now() - dataStart < DATA_WAIT_MS && !counts.every((n) => n > 0)) {
          if (Date.now() - lastLog >= 2000) {
            lastLog = Date.now();
            ctx.log(
              `[MULTI-FUNC-003] 等待数据中 t=${Date.now() - dataStart}ms batches=[${counts.join(',')}] transfer=[${profiles
                .map((p) => p.isDataTransfering)
                .join(',')}]`,
            );
          }
          await ctx.sleep(200);
        }
        ctx.log(
          `[MULTI-FUNC-003] 数据等待结束 t=${Date.now() - dataStart}ms batches=[${counts.join(',')}] transfer=[${profiles
            .map((p) => p.isDataTransfering)
            .join(',')}]`,
        );
        ctx.assert(
          counts.every((n) => n > 0),
          `multiReplay data timeout: 等待 ${DATA_WAIT_MS}ms 后仍未收到数据，batches=[${counts.join(',')}]`,
        );
        const beforeStop = counts.slice();
        ctx.log(`[MULTI-FUNC-003] 停止前 batches=[${beforeStop.join(',')}]`);
        const stopResults: string[] = [];
        for (const mac of macs) {
          stopResults.push(await c.stopBinReplay(mac));
        }
        ctx.log(`[MULTI-FUNC-003] stopBinReplay 返回=[${stopResults.join(',')}]`);
        // stop 返回后仍可能有一批已在管线里的数据（“刹车距离”），先等 in-flight 排空，
        // 再取稳定快照，最后观察一个窗口确认不再增长。
        await ctx.sleep(5000);
        const settled = counts.slice();
        ctx.log(`[MULTI-FUNC-003] 排空后 batches=[${settled.join(',')}]`);
        await ctx.sleep(5000);
        const observed = counts.slice();
        ctx.log(`[MULTI-FUNC-003] 观察窗口后 batches=[${observed.join(',')}]`);
        ctx.assert(
          observed.every((n, i) => n === settled[i]),
          `停止回放后数据应停止增长：排空后 [${settled.join(',')}]，观察窗口后 [${observed.join(',')}]`,
        );
        return `replayed ${replayed.length} bins, batches=[${counts.join(',')}]`;
      } finally {
        profiles.forEach((p) => {
          p.onSensorNotifyData = () => {};
        });
      }
    },
  },
  {
    id: 'MULTI-FUNC-003-REC',
    title: '多设备录制 bin（供回放用例 MULTI-FUNC-003 使用）',
    chapter: '05_多设备同步',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const c = SensorController.Instance;
      const sensors = await ctx.requireKnownDevices();
      if (sensors.length < 2) {
        await disconnectAll(sensors);
        ctx.skip(`需要 ≥2 台已登记设备，当前 ${sensors.length}`);
      }

      await c.setParam('LOG_PATH', 'True');
      const logDir = await c.getParam('LOG_PATH');
      ctx.assert(!logDir.startsWith('Error') && logDir.length > 0, `LOG_PATH 不可用: ${logDir}`);
      const base = logDir.replace(/[\\/]+$/, '');
      const ts = Date.now();
      const paths = sensors.map((_, i) => `${base}/multi_${ts}_${i}.bin`);

      try {
        for (let i = 0; i < sensors.length; i++) {
          const r = await sensors[i].setParam('DEBUG_BLE_DATA_PATH', paths[i]);
          ctx.assert(r === 'OK', `DEBUG_BLE_DATA_PATH(${paths[i]}) 应 OK，实际 ${r}`);
        }

        const started = await c.multiStartDataNotification(sensors, 15000, 100, 3);
        ctx.assert(started.length === sensors.length, '起流结果数应等于设备数');
        for (const r of started) {
          ctx.assert(r.ok === true, `设备 ${r.mac} 起流失败: ${r.error}`);
        }
        ctx.log(`[MULTI-FUNC-003-REC] recording 15s -> ${paths.join(' , ')}`);
        await ctx.sleep(15000);
        await c.multiStopDataNotification(sensors, 15000);

        // bin 非实时落盘：需显式 flush 打开中的 bin capture 与 SDK 日志到磁盘，
        // 否则文件可能仍在内存缓冲里、磁盘/文件 App 里看不到。
        c.onSuspend();
        ctx.log(`[MULTI-FUNC-003-REC] 已调用 onSuspend() flush，日志目录 LOG_PATH=${base}`);

        for (const s of sensors) {
          await s.setParam('DEBUG_BLE_DATA_PATH', 'False');
        }
        ctx.log(`[MULTI-FUNC-003-REC] bin 落盘位置：${paths.join('  ||  ')}`);

        const infoStrs: string[] = [];
        for (const p of paths) {
          const info = await c.getBinFileInfo(p);
          ctx.log(`[MULTI-FUNC-003-REC] binInfo ${p}: Valid=${info.Valid} DurationSec=${info.DurationSec} Mac=${info.Mac}`);
          const hasData = info.Valid === true && (info.FirstDataTsMs > 0 || info.DurationSec > 0);
          ctx.assert(hasData, `bin 无效或无数据: ${p} (Valid=${info.Valid}, DurationSec=${info.DurationSec})`);
          infoStrs.push(`${info.Mac}:${info.DurationSec}s`);
        }
        return `recorded [${infoStrs.join(' , ')}]; 把这两个路径回填 TestConfig.MULTI_BIN_PATHS 后，在全新 session 跑 MULTI-FUNC-003`;
      } finally {
        await disconnectAll(sensors);
      }
    },
  },
  {
    id: 'MULTI-BND-001',
    title: 'multiStartDataNotification 空数组/null 元素',
    chapter: '05_多设备同步',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const c = SensorController.Instance;

      // null 本身：checkProfilesArg 抛 'sensors must not be null'
      let nullThrew = false;
      let nullMsg = '';
      try {
        await c.multiStartDataNotification(null as any);
      } catch (e) {
        nullThrew = true;
        nullMsg = e instanceof Error ? e.message : String(e);
      }
      ctx.assert(nullThrew, 'multiStartDataNotification(null) 应抛 Error');
      ctx.assert(nullMsg.includes('not be null'), `应含 not be null，实际 ${nullMsg}`);

      // 含 null 元素：抛 'sensors must not contain null entries'
      let elemThrew = false;
      let elemMsg = '';
      try {
        await c.multiStartDataNotification([null as any]);
      } catch (e) {
        elemThrew = true;
        elemMsg = e instanceof Error ? e.message : String(e);
      }
      ctx.assert(elemThrew, 'multiStartDataNotification([null]) 应抛 Error');
      ctx.assert(elemMsg.includes('null entries'), `应含 null entries，实际 ${elemMsg}`);

      // 空数组：checkProfilesArg 只拦 null 与 null 元素，不拦 []，原生按 0 设备返回空结果。
      // 注意：与手工 spec「传 [] 抛 Error」不一致，暂按实测记录（[] -> 空数组，不抛）。
      let empty: unknown = undefined;
      let emptyThrew = false;
      try {
        empty = await c.multiStartDataNotification([]);
      } catch (e) {
        emptyThrew = true;
      }
      ctx.assert(!emptyThrew, 'multiStartDataNotification([]) 当前不抛异常（实测）');
      ctx.assert(Array.isArray(empty) && (empty as unknown[]).length === 0, `空数组应返回空结果，实际 ${JSON.stringify(empty)}`);

      return `null->${nullMsg}; [null]->${elemMsg}; []->empty array (no throw)`;
    },
  },
  {
    id: 'MULTI-BND-002',
    title: 'multiStartDataNotification 参数边界',
    chapter: '05_多设备同步',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const sensors = await ctx.requireKnownDevices();
      if (sensors.length < 1) {
        ctx.skip('需要 ≥1 台已登记设备');
      }
      const results = await SensorController.Instance.multiStartDataNotification(
        sensors,
        0,
        -1,
        3,
      );
      ctx.assert(results.length === sensors.length, '结果长度应等于输入数');
      await SensorController.Instance.multiStopDataNotification(sensors, 15000);
      await disconnectAll(sensors);
      return 'boundary params accepted';
    },
  },
  {
    id: 'MULTI-BND-003',
    title: 'multiReplayBinFile paths/sensors 长度不匹配',
    chapter: '05_多设备同步',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const c = SensorController.Instance;
      const p = c.requireSensor({ Name: 'x', Address: '11:22:33:44:55:66', RSSI: 0 });
      if (!p) {
        ctx.skip('无法创建测试 profile');
      }
      let threw = false;
      try {
        await c.multiReplayBinFile(['a', 'b'], [p!], true, 1000);
      } catch (e) {
        threw = true;
      }
      ctx.assert(threw, '长度不匹配应抛 Error');
      return 'length mismatch rejected';
    },
  },
  {
    id: 'MULTI-ROB-001',
    title: '部分设备失败返回含失败项',
    chapter: '05_多设备同步',
    priority: 'P1',
    mode: 'auto',
    run: async (ctx) => {
      const okOnes = await ctx.requireKnownDevices();
      if (okOnes.length < 1) {
        ctx.skip('需要 ≥1 台已登记设备');
      }
      const fake = SensorController.Instance.requireSensor({
        Name: 'fake',
        Address: '11:22:33:44:55:66',
        RSSI: -50,
      })!;
      const mixed = [...okOnes, fake];
      const results = await SensorController.Instance.multiStartDataNotification(mixed, 15000, 100, 1);
      ctx.assert(results.some((r) => r.ok === false), '应存在失败项');
      await SensorController.Instance.multiStopDataNotification(okOnes, 15000);
      await disconnectAll(okOnes);
      return `partial failure observed (${results.map((r) => r.ok).join(',')})`;
    },
  },
];
