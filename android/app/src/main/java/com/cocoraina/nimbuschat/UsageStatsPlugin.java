package com.cocoraina.nimbuschat;

import android.app.AppOpsManager;
import android.app.KeyguardManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.Process;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Bridges Android's UsageStatsManager (foreground time per app) to
 * the JS side. Requires PACKAGE_USAGE_STATS, which is an AppOps
 * permission the user must grant manually in
 * Settings → 应用使用情况 (Settings.ACTION_USAGE_ACCESS_SETTINGS).
 *
 * Derives foreground intervals from UsageEvents in the device's local day.
 * Querying daily UsageStats buckets can include time before local midnight.
 */
@CapacitorPlugin(name = "UsageStats")
public class UsageStatsPlugin extends Plugin {
    // These system event values are not exposed by every Android SDK stub.
    private static final int SCREEN_NON_INTERACTIVE = 16;
    private static final int KEYGUARD_SHOWN = 17;
    private static final int DEVICE_SHUTDOWN = 26;
    private static final int DEVICE_STARTUP = 27;


    @PluginMethod
    public void hasPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isUsageAccessGranted());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to open usage access settings: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getDailyUsage(PluginCall call) {
        if (!isUsageAccessGranted()) {
            call.reject("Permission not granted");
            return;
        }

        UsageStatsManager manager =
            (UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
        if (manager == null) {
            call.reject("UsageStatsManager unavailable");
            return;
        }

        // Local midnight → now, in the device's default timezone.
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        final long start = cal.getTimeInMillis();
        final long end = System.currentTimeMillis();

        // Look back for an app that was already open at local midnight.
        cal.add(Calendar.DATE, -1);
        UsageEvents events = manager.queryEvents(cal.getTimeInMillis(), end);
        if (events == null) {
            call.reject("Usage events unavailable");
            return;
        }
        Map<String, Long> stats = new HashMap<>();
        UsageEvents.Event event = new UsageEvents.Event();
        String foreground = null;
        long openedAt = start;
        while (events.hasNextEvent()) {
            events.getNextEvent(event);
            int type = event.getEventType();
            String pkg = event.getPackageName();
            long timestamp = event.getTimeStamp();
            boolean resumed = type == UsageEvents.Event.MOVE_TO_FOREGROUND && pkg != null;
            boolean ended = type == SCREEN_NON_INTERACTIVE
                    || type == KEYGUARD_SHOWN
                    || type == DEVICE_SHUTDOWN
                    || type == DEVICE_STARTUP
                    || (type == UsageEvents.Event.MOVE_TO_BACKGROUND && pkg != null && pkg.equals(foreground));
            if (!ended && (!resumed || pkg.equals(foreground))) continue;
            addInterval(stats, foreground, openedAt, timestamp, start);
            foreground = resumed ? pkg : null;
            openedAt = timestamp;
        }
        // Some devices omit the event that closes the last interval. Avoid
        // counting that unresolved tail if the screen is currently locked/off.
        Context context = getContext();
        PowerManager power = context.getSystemService(PowerManager.class);
        KeyguardManager keyguard = context.getSystemService(KeyguardManager.class);
        if (power != null && power.isInteractive() && keyguard != null && !keyguard.isKeyguardLocked()) {
            addInterval(stats, foreground, openedAt, end, start);
        }

        JSArray apps = new JSArray();
        PackageManager pm = getContext().getPackageManager();
        Set<String> excluded = new HashSet<>();
        excluded.add("android");
        excluded.add("com.android.systemui");
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        for (ResolveInfo launcher : pm.queryIntentActivities(home, 0)) {
            if (launcher.activityInfo != null) excluded.add(launcher.activityInfo.packageName);
        }
        long totalMs = 0L;
        for (Map.Entry<String, Long> entry : stats.entrySet()) {
            String pkg = entry.getKey();
            if (excluded.contains(pkg)) continue;
            long appMs = entry.getValue();
            totalMs += appMs;
            long minutes = appMs / 60000L;
            if (minutes <= 0) continue;
            String label;
            try {
                ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
                label = pm.getApplicationLabel(ai).toString();
            } catch (PackageManager.NameNotFoundException e) {
                label = pkg;
            }
            JSObject row = new JSObject();
            try {
                row.put("package_name", pkg);
                row.put("app_name", label);
                row.put("total_minutes", minutes);
            } catch (Exception ignored) {
            }
            apps.put(row);
        }

        JSObject ret = new JSObject();
        try {
            ret.put("apps", apps);
            ret.put("total_minutes", totalMs / 60000L);
        } catch (Exception ignored) {
        }
        call.resolve(ret);
    }

    private static void addInterval(Map<String, Long> stats, String pkg, long from, long to, long start) {
        long duration = to - Math.max(from, start);
        if (pkg != null && duration > 0) stats.merge(pkg, duration, Long::sum);
    }

    private boolean isUsageAccessGranted() {
        Context ctx = getContext();
        AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
        if (ops == null) return false;
        int mode;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            mode = ops.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                ctx.getPackageName());
        } else {
            mode = ops.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                ctx.getPackageName());
        }
        return mode == AppOpsManager.MODE_ALLOWED;
    }
}
