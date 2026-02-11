# Sentry enableAutoPerformanceTracing Jitter Reproduction

Minimal React Native app demonstrating that `@sentry/react-native`'s `enableAutoPerformanceTracing` causes UI jitter during fast gestures due to `SentryFramesTracker` CADisplayLink overhead.

## The Issue

When `enableAutoPerformanceTracing: true`, Sentry registers a `CADisplayLink` callback via `SentryFramesTracker` that runs every frame. This competes with gesture event dispatch on the main thread, causing dropped frames and visible stutter during fast pan gestures.

## How to Reproduce

1. Clone and install:
   ```sh
   yarn install
   cd ios && pod install && cd ..
   ```

2. Replace the DSN in `App.tsx` with a real Sentry DSN (or leave as-is — the jitter occurs even with an invalid DSN).

3. Run the app:
   ```sh
   yarn ios
   ```

4. **Baseline test (Perf Tracing OFF):** Press "Start (6s)" and pan fast back and forth on the dashed area for 6 seconds. You should see minimal or zero red jitter spikes.

5. **Toggle Perf Tracing ON**, kill and restart the app.

6. **Perf tracing test (ON):** Press "Start (6s)" and pan fast again. You should see significantly more red jitter spikes in the chart.

## Sentry Config

```ts
Sentry.init({
  dsn: '...',
  enableAutoPerformanceTracing: true, // jitter occurs when true
  tracesSampleRate: 0,
  replaysOnErrorSampleRate: 0,
  replaysSessionSampleRate: 0,
});
```

## Environment

- React Native 0.83.2
- @sentry/react-native ^6.14.0
- react-native-reanimated ^3.19.4
- react-native-gesture-handler ^2.24.0
- iOS (not tested on Android)

## How It Works

The app measures intervals between consecutive pan gesture events dispatched on the UI thread via `Date.now()`. When `SentryFramesTracker`'s CADisplayLink is active, it adds overhead to each frame, causing some gesture event intervals to exceed the 20ms jitter threshold. Results are displayed as a chart after a 6-second test window.
