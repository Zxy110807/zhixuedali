package com.zhixuedali.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * 拍照搜题用的照片文件：相机应用不能直接写我们应用私有目录里的文件，
 * 所以由这个内容提供者转一道手——相机往里写，网页从里面读。
 */
public class ShotProvider extends ContentProvider {

    static final String AUTHORITY = "com.zhixuedali.app.shots";

    private static File dir(Context ctx) {
        return new File(ctx.getCacheDir(), "shots");
    }

    /** 新建一个空照片文件，返回它的 content:// 地址；上一次的旧照片顺手清掉。 */
    static Uri newShot(Context ctx) {
        File dir = dir(ctx);
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
            f.delete();
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        File shot = new File(dir, "shot-" + System.currentTimeMillis() + ".jpg");
        try {
            //noinspection ResultOfMethodCallIgnored
            shot.createNewFile();
        } catch (IOException e) {
            return null;
        }
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(shot.getName()).build();
    }

    /** 相机是不是真的把照片写进去了。 */
    static boolean hasPhoto(Context ctx, Uri uri) {
        File f = fileOf(ctx, uri);
        return f != null && f.length() > 0;
    }

    private static File fileOf(Context ctx, Uri uri) {
        String name = uri == null ? null : uri.getLastPathSegment();
        if (name == null || name.contains("/") || name.contains("..")) return null;
        return new File(dir(ctx), name);
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = fileOf(getContext(), uri);
        if (f == null) throw new FileNotFoundException(String.valueOf(uri));
        int flags = mode != null && mode.contains("w")
            ? ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE
            : ParcelFileDescriptor.MODE_READ_ONLY;
        return ParcelFileDescriptor.open(f, flags);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File f = fileOf(getContext(), uri);
        MatrixCursor cursor = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, 1);
        cursor.addRow(new Object[]{f == null ? "" : f.getName(), f == null ? 0L : f.length()});
        return cursor;
    }

    @Override
    public String getType(Uri uri) {
        return "image/jpeg";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        File f = fileOf(getContext(), uri);
        return f != null && f.delete() ? 1 : 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        return 0;
    }
}
