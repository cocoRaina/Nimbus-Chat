package com.cocoraina.nimbuschat;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

@CapacitorPlugin(name = "ChatFileSave")
public class ChatFileSavePlugin extends Plugin {
    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name");
        String content = call.getString("content");
        if (name == null || name.trim().isEmpty() || content == null) {
            call.reject("文件名或内容无效");
            return;
        }

        String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String mimeType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mimeType == null ? "application/octet-stream" : mimeType)
            .putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(call, intent, "savePickedFile");
        } catch (ActivityNotFoundException error) {
            call.reject("找不到系统文件选择器", error);
        }
    }

    @ActivityCallback
    private void savePickedFile(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.resolve();
            return;
        }
        Uri target = result.getData() == null ? null : result.getData().getData();
        String content = call.getString("content");
        if (target == null || content == null) {
            call.reject("无法打开选定的保存位置");
            return;
        }
        getBridge().execute(() -> {
            try (OutputStream output = getContext().getContentResolver().openOutputStream(target, "w")) {
                if (output == null) throw new IOException("无法打开文件");
                output.write(content.getBytes(StandardCharsets.UTF_8));
            } catch (IOException | SecurityException error) {
                call.reject("保存文件失败", error);
                return;
            }
            call.resolve();
        });
    }
}
