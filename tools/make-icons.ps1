# Draws NoteSpin's icon (three sticky notes fanned on a hub: the desktop app's icon, drawn the same way) and
# writes the pictures a phone needs into ..icons:
#   icon-192.png, icon-512.png    the app's icon (on a dark rounded square)
#   icon-maskable-512.png         for Android, which cuts it to its own shape (the picture kept inside the middle 80%)
#   apple-touch-icon.png          for an iPhone's Home Screen (180 x 180, square: iOS rounds the corners)
# Run it with Windows PowerShell:  powershell -ExecutionPolicy Bypass -File toolsmake-icons.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$dir = Join-Path $root 'icons'
New-Item -ItemType Directory -Force $dir | Out-Null

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

public static class NsIcon
{
    static GraphicsPath Round(RectangleF r, float rad)
    {
        var p = new GraphicsPath();
        float d = rad * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    static void Card(Graphics g, float s, float angle, Color body, Color band, bool lines)
    {
        var st = g.Save();
        float px = s * 0.5f, py = s * 0.86f;
        g.TranslateTransform(px, py);
        g.RotateTransform(angle);
        float w = s * 0.66f, h = s * 0.70f;
        var r = new RectangleF(-w / 2, -h, w, h);
        float rad = Math.Max(1f, s * 0.06f);
        using (var path = Round(r, rad))
        {
            if (s >= 32)
                using (var sh = new SolidBrush(Color.FromArgb(70, 0, 0, 0)))
                {
                    g.TranslateTransform(s * 0.015f, s * 0.02f);
                    g.FillPath(sh, path);
                    g.TranslateTransform(-s * 0.015f, -s * 0.02f);
                }
            using (var b = new SolidBrush(body)) g.FillPath(b, path);
            var clip = g.Clip;
            g.SetClip(path);
            using (var b = new SolidBrush(band)) g.FillRectangle(b, r.X, r.Y, w, h * 0.2f);
            g.Clip = clip;
            if (lines)
            {
                using (var b = new SolidBrush(Color.FromArgb(150, 60, 52, 30)))
                {
                    float lh = Math.Max(1f, s * 0.045f);
                    for (int i = 0; i < 3; i++)
                    {
                        float lw = w * (i == 2 ? 0.45f : 0.7f);
                        g.FillRectangle(b, r.X + w * 0.14f, r.Y + h * (0.36f + i * 0.17f), lw, lh);
                    }
                }
            }
            if (s >= 48)
                using (var pen = new Pen(Color.FromArgb(60, 0, 0, 0), Math.Max(1f, s / 128f))) g.DrawPath(pen, path);
        }
        g.Restore(st);
    }

    public static Bitmap Draw(int s)
    {
        var bmp = new Bitmap(s, s, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.Clear(Color.Transparent);
            Card(g, s, -26f, Color.FromArgb(150, 205, 255), Color.FromArgb(96, 160, 230), false);
            Card(g, s, 22f, Color.FromArgb(255, 170, 205), Color.FromArgb(232, 110, 160), false);
            Card(g, s, -2f, Color.FromArgb(255, 236, 128), Color.FromArgb(240, 196, 60), s >= 24);
            float hr = s * 0.10f, cx = s * 0.5f, cy = s * 0.86f;
            using (var b = new SolidBrush(Color.FromArgb(46, 50, 60))) g.FillEllipse(b, cx - hr, cy - hr, hr * 2, hr * 2);
            using (var b = new SolidBrush(Color.FromArgb(170, 178, 190))) g.FillEllipse(b, cx - hr * 0.45f, cy - hr * 0.45f, hr * 0.9f, hr * 0.9f);
        }
        return bmp;
    }


    static readonly Color Back = Color.FromArgb(21, 23, 28);   // the app's background, #15171c

    /// <summary>The icon on a background: size s, the cards drawn at scale of it, the background's corner radius (0: square).</summary>
    public static void Write(string path, int s, float scale, float corner)
    {
        using (var bmp = new Bitmap(s, s, PixelFormat.Format32bppArgb))
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.Clear(Color.Transparent);
            using (var b = new SolidBrush(Back))
            {
                if (corner > 0) using (var p = Round(new RectangleF(0, 0, s, s), corner)) g.FillPath(b, p);
                else g.FillRectangle(b, 0, 0, s, s);
            }
            int a = (int)Math.Round(s * scale);
            using (var art = Draw(a))
            {
                // the drawing stands low in its square (its hub near the bottom): raised a little, so it looks centred
                float x = (s - a) / 2f, y = (s - a) / 2f - a * 0.04f;
                g.DrawImage(art, x, y, a, a);
            }
            bmp.Save(path, ImageFormat.Png);
        }
    }
}
"@

[NsIcon]::Write((Join-Path $dir 'icon-192.png'), 192, 0.74, 192 * 0.22)
[NsIcon]::Write((Join-Path $dir 'icon-512.png'), 512, 0.74, 512 * 0.22)
[NsIcon]::Write((Join-Path $dir 'icon-maskable-512.png'), 512, 0.62, 0)
[NsIcon]::Write((Join-Path $dir 'apple-touch-icon.png'), 180, 0.74, 0)
"Wrote the icons to $dir"
