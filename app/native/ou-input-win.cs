// ou-input (Windows): tiny input and screenshot helper for Open Use.
// Same protocol as the macOS helper: one JSON request per line on stdin, one JSON reply per line on stdout.
// The process is per-monitor DPI aware, so every coordinate here is in physical screen pixels;
// the app converts from Electron's DIP coordinates before sending.
// Build: csc /nologo /optimize /target:exe /platform:x64 /r:System.Web.Extensions.dll /r:System.Drawing.dll /out:ou-input.exe ou-input-win.cs

using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class OuInput
{
    // ---------------- Win32 ----------------
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public int mouseData; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
    [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize, dwTime; }

    const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_LEFTDOWN = 0x2, MOUSEEVENTF_LEFTUP = 0x4, MOUSEEVENTF_RIGHTDOWN = 0x8, MOUSEEVENTF_RIGHTUP = 0x10,
        MOUSEEVENTF_MIDDLEDOWN = 0x20, MOUSEEVENTF_MIDDLEUP = 0x40, MOUSEEVENTF_WHEEL = 0x800, MOUSEEVENTF_HWHEEL = 0x1000;
    const uint KEYEVENTF_EXTENDEDKEY = 0x1, KEYEVENTF_KEYUP = 0x2, KEYEVENTF_UNICODE = 0x4;

    [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
    [DllImport("user32.dll")] static extern short VkKeyScan(char ch);
    delegate bool EnumWindowsProc(IntPtr h, IntPtr lp);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
    [DllImport("kernel32.dll")] static extern uint GetTickCount();

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    static readonly int InputSize = Marshal.SizeOf(typeof(INPUT));

    static void Reply(object id, bool ok, Dictionary<string, object> payload = null)
    {
        var o = payload ?? new Dictionary<string, object>();
        o["id"] = id;
        o["ok"] = ok;
        Console.Out.WriteLine(Json.Serialize(o));
        Console.Out.Flush();
    }

    static double Num(Dictionary<string, object> r, string k, double fallback = 0)
    {
        object v;
        if (r == null || !r.TryGetValue(k, out v) || v == null) return fallback;
        try { return Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture); } catch { return fallback; }
    }
    static string Str(Dictionary<string, object> r, string k, string fallback = "")
    {
        object v;
        return r.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : fallback;
    }
    static bool Bool(Dictionary<string, object> r, string k)
    {
        object v;
        return r.TryGetValue(k, out v) && v is bool && (bool)v;
    }

    static POINT Cursor() { POINT p; GetCursorPos(out p); return p; }

    static void Mouse(uint flags, int data = 0)
    {
        var i = new INPUT { type = INPUT_MOUSE };
        i.u.mi = new MOUSEINPUT { dwFlags = flags, mouseData = data };
        SendInput(1, new[] { i }, InputSize);
    }

    static void Key(ushort vk, bool up)
    {
        var i = new INPUT { type = INPUT_KEYBOARD };
        uint f = up ? KEYEVENTF_KEYUP : 0;
        if (Extended.Contains(vk)) f |= KEYEVENTF_EXTENDEDKEY;
        i.u.ki = new KEYBDINPUT { wVk = vk, dwFlags = f };
        SendInput(1, new[] { i }, InputSize);
    }

    static void Unicode(char ch)
    {
        var d = new INPUT { type = INPUT_KEYBOARD };
        d.u.ki = new KEYBDINPUT { wScan = ch, dwFlags = KEYEVENTF_UNICODE };
        var u = new INPUT { type = INPUT_KEYBOARD };
        u.u.ki = new KEYBDINPUT { wScan = ch, dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP };
        SendInput(2, new[] { d, u }, InputSize);
    }

    static void Move(int x, int y) { SetCursorPos(x, y); }

    // Smooth glide so the user can follow what the agent does.
    static void Glide(int x, int y, double duration = 0.18)
    {
        var s = Cursor();
        int steps = Math.Max(6, (int)(duration * 90));
        for (int i = 1; i <= steps; i++)
        {
            double t = (double)i / steps;
            double e = t < 0.5 ? 2 * t * t : 1 - Math.Pow(-2 * t + 2, 2) / 2;
            Move((int)Math.Round(s.X + (x - s.X) * e), (int)Math.Round(s.Y + (y - s.Y) * e));
            Thread.Sleep((int)(duration * 1000 / steps));
        }
    }

    // ---------------- Keys ----------------
    static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0xA3, 0xA5 };
    static readonly Dictionary<string, ushort> Keys = new Dictionary<string, ushort>
    {
        { "return", 0x0D }, { "enter", 0x0D }, { "tab", 0x09 }, { "space", 0x20 }, { "backspace", 0x08 }, { "delete", 0x08 },
        { "forwarddelete", 0x2E }, { "del", 0x2E }, { "escape", 0x1B }, { "esc", 0x1B }, { "insert", 0x2D },
        { "home", 0x24 }, { "end", 0x23 }, { "pageup", 0x21 }, { "pagedown", 0x22 },
        { "left", 0x25 }, { "up", 0x26 }, { "right", 0x27 }, { "down", 0x28 },
        { "capslock", 0x14 }, { "printscreen", 0x2C }, { "volumeup", 0xAF }, { "volumedown", 0xAE }, { "mute", 0xAD },
        { "shift", 0x10 }, { "ctrl", 0x11 }, { "control", 0x11 }, { "alt", 0x12 }, { "option", 0x12 }, { "opt", 0x12 },
        { "win", 0x5B }, { "windows", 0x5B }, { "super", 0x5B }, { "meta", 0x5B },
        // Agents trained on Mac shortcuts send cmd+c; on Windows that means Ctrl+C.
        { "cmd", 0x11 }, { "command", 0x11 },
        { "=", 0xBB }, { "-", 0xBD }, { ",", 0xBC }, { ".", 0xBE }, { "/", 0xBF }, { ";", 0xBA }, { "'", 0xDE },
        { "[", 0xDB }, { "]", 0xDD }, { "\\", 0xDC }, { "`", 0xC0 },
    };
    static readonly HashSet<string> Modifiers = new HashSet<string> { "cmd", "command", "meta", "super", "win", "windows", "shift", "option", "opt", "alt", "ctrl", "control" };
    static readonly Dictionary<string, string> Aliases = new Dictionary<string, string>
    {
        { "arrowleft", "left" }, { "arrowright", "right" }, { "arrowup", "up" }, { "arrowdown", "down" },
        { "plus", "=" }, { "minus", "-" }, { "period", "." }, { "comma", "," },
    };

    static ushort Vk(string name)
    {
        ushort v;
        if (Keys.TryGetValue(name, out v)) return v;
        if (name.Length == 1)
        {
            char c = char.ToUpperInvariant(name[0]);
            if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return c;
        }
        if (name.Length >= 2 && name[0] == 'f')
        {
            int n;
            if (int.TryParse(name.Substring(1), out n) && n >= 1 && n <= 24) return (ushort)(0x70 + n - 1);
        }
        throw new Exception("Unknown key \"" + name + "\"");
    }

    static void PressCombo(string combo, bool dryRun)
    {
        var parts = new List<string>();
        foreach (var p in combo.ToLowerInvariant().Split('+')) if (p.Trim().Length > 0) parts.Add(p.Trim());
        // "ctrl++" style: a trailing empty part means the plus key itself
        if (combo.EndsWith("+") && combo.Length > 1) parts.Add("=");
        var mods = parts.FindAll(p => Modifiers.Contains(p));
        var keys = parts.FindAll(p => !Modifiers.Contains(p));
        if (keys.Count == 0 && mods.Count > 0) { keys.Add(mods[mods.Count - 1]); mods.RemoveAt(mods.Count - 1); }
        if (keys.Count == 0) throw new Exception("No key in \"" + combo + "\"");
        string name = keys[keys.Count - 1];
        string alias;
        if (Aliases.TryGetValue(name, out alias)) name = alias;
        ushort vk = Vk(name);
        var modVks = new List<ushort>();
        foreach (var m in mods) { var mv = Vk(m); if (!modVks.Contains(mv)) modVks.Add(mv); }
        if (dryRun) return;
        foreach (var m in modVks) { Key(m, false); Thread.Sleep(8); }
        Key(vk, false); Thread.Sleep(12); Key(vk, true);
        for (int i = modVks.Count - 1; i >= 0; i--) { Thread.Sleep(8); Key(modVks[i], true); }
        Thread.Sleep(25);
    }

    static void TypeText(string text)
    {
        foreach (char ch in text)
        {
            if (ch == '\r') continue;
            if (ch == '\n') { PressCombo("return", false); continue; }
            if (ch == '\t') { PressCombo("tab", false); continue; }
            Unicode(ch);
            Thread.Sleep(4);
        }
    }

    // ---------------- Mouse ----------------
    static void Click(int x, int y, string button, int count)
    {
        uint down = MOUSEEVENTF_LEFTDOWN, up = MOUSEEVENTF_LEFTUP;
        if (button == "right") { down = MOUSEEVENTF_RIGHTDOWN; up = MOUSEEVENTF_RIGHTUP; }
        else if (button == "middle") { down = MOUSEEVENTF_MIDDLEDOWN; up = MOUSEEVENTF_MIDDLEUP; }
        for (int i = 0; i < Math.Max(1, count); i++)
        {
            Mouse(down); Thread.Sleep(18); Mouse(up); Thread.Sleep(40);
        }
    }

    static void WithModifiers(List<string> mods, Action a)
    {
        var vks = new List<ushort>();
        foreach (var m in mods) { try { var v = Vk(m.ToLowerInvariant()); if (!vks.Contains(v)) vks.Add(v); } catch { } }
        foreach (var v in vks) Key(v, false);
        try { a(); } finally { for (int i = vks.Count - 1; i >= 0; i--) Key(vks[i], true); }
    }

    // ---------------- Windows and apps ----------------
    static string AppName(uint pid)
    {
        try
        {
            var p = Process.GetProcessById((int)pid);
            try
            {
                var d = p.MainModule.FileVersionInfo.FileDescription;
                if (!string.IsNullOrWhiteSpace(d)) return d.Trim();
            }
            catch { }
            return p.ProcessName;
        }
        catch { return ""; }
    }

    static bool Cloaked(IntPtr h)
    {
        int c;
        return DwmGetWindowAttribute(h, 14 /* DWMWA_CLOAKED */, out c, 4) == 0 && c != 0;
    }

    static List<Dictionary<string, object>> ListWindows()
    {
        var own = (uint)Process.GetCurrentProcess().Id;
        var outList = new List<Dictionary<string, object>>();
        EnumWindows((h, lp) =>
        {
            if (!IsWindowVisible(h) || IsIconic(h) || Cloaked(h)) return true;
            if (GetWindow(h, 4 /* GW_OWNER */) != IntPtr.Zero) return true;
            int ex = GetWindowLong(h, -20 /* GWL_EXSTYLE */);
            if ((ex & 0x80 /* WS_EX_TOOLWINDOW */) != 0) return true;
            var sb = new StringBuilder(512);
            GetWindowText(h, sb, 512);
            string title = sb.ToString();
            if (title.Length == 0 || title == "Program Manager") return true;
            RECT r;
            if (DwmGetWindowAttribute(h, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
            int w = r.Right - r.Left, hh = r.Bottom - r.Top;
            if (w < 40 || hh < 40) return true;
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            if (pid == own) return true;
            string app = AppName(pid);
            if (app == "Open Use" || title == "Open Use Overlay") return true;
            outList.Add(new Dictionary<string, object> {
                { "app", app }, { "title", title }, { "pid", (int)pid },
                { "x", r.Left }, { "y", r.Top }, { "width", w }, { "height", hh },
            });
            return true;
        }, IntPtr.Zero);
        return outList;
    }

    static string Frontmost()
    {
        var h = GetForegroundWindow();
        if (h == IntPtr.Zero) return "";
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        return AppName(pid);
    }

    // Launch an app by name ("notepad", "Google Chrome"), a path, or open a file/URL, optionally with an app.
    static void Open(string name, string target)
    {
        if (name.Length == 0) { Shell(target, null); return; }
        string exe = ResolveApp(name);
        Shell(exe ?? name, target.Length > 0 ? target : null);
    }

    static void Shell(string file, string args)
    {
        var psi = new ProcessStartInfo(file) { UseShellExecute = true };
        if (args != null) psi.Arguments = "\"" + args.Replace("\"", "\\\"") + "\"";
        Process.Start(psi);
    }

    // Find a Start menu shortcut whose name matches, so "Google Chrome" or "Word" works like on the Mac.
    static string ResolveApp(string name)
    {
        if (File.Exists(name)) return name;
        string want = name.ToLowerInvariant().Replace(".exe", "").Replace(".lnk", "");
        var roots = new[] {
            Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu),
            Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
        };
        string partial = null;
        foreach (var root in roots)
        {
            if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
            string[] files;
            try { files = Directory.GetFiles(root, "*.lnk", SearchOption.AllDirectories); } catch { continue; }
            foreach (var f in files)
            {
                string n = Path.GetFileNameWithoutExtension(f).ToLowerInvariant();
                if (n == want) return f;
                if (partial == null && n.StartsWith(want) && !n.Contains("uninstall")) partial = f;
            }
        }
        return partial;
    }

    // ---------------- Screenshots ----------------
    static void Capture(int x, int y, int w, int h, string file)
    {
        using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
            bmp.Save(file, ImageFormat.Png);
        }
    }

    // ---------------- Main loop ----------------
    static void Main()
    {
        // Per-monitor v2, falling back to system DPI awareness on older Windows.
        try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { try { SetProcessDPIAware(); } catch { } }
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        string line;
        while ((line = stdin.ReadLine()) != null)
        {
            Dictionary<string, object> req;
            try { req = Json.Deserialize<Dictionary<string, object>>(line); } catch { continue; }
            if (req == null) continue;
            object id;
            req.TryGetValue("id", out id);
            string op = Str(req, "op");
            var cur = Cursor();
            int px = (int)Math.Round(Num(req, "x", cur.X)), py = (int)Math.Round(Num(req, "y", cur.Y));
            try
            {
                switch (op)
                {
                    case "status":
                        Reply(id, true, new Dictionary<string, object> { { "accessibility", true }, { "screenRecording", true } });
                        break;
                    case "automation":
                        Reply(id, true, new Dictionary<string, object> { { "automation", true }, { "code", 0 } });
                        break;
                    case "cursor":
                        Reply(id, true, new Dictionary<string, object> { { "x", cur.X }, { "y", cur.Y } });
                        break;
                    case "move":
                        Glide(px, py);
                        Reply(id, true);
                        break;
                    case "click":
                    {
                        // restore: the agent has its own drawn cursor; the real pointer jumps
                        // in for the click and goes straight back to where the user left it.
                        bool restore = Bool(req, "restore");
                        var home = cur;
                        if (restore) { Move(px, py); Thread.Sleep(12); } else { Glide(px, py); Thread.Sleep(30); }
                        var mods = new List<string>();
                        object mv;
                        if (req.TryGetValue("modifiers", out mv) && mv is ArrayList) foreach (var m in (ArrayList)mv) mods.Add(Convert.ToString(m));
                        string button = Str(req, "button", "left");
                        int count = (int)Num(req, "clicks", 1);
                        WithModifiers(mods, () => Click(px, py, button, count));
                        if (restore) { Thread.Sleep(15); Move(home.X, home.Y); }
                        Reply(id, true);
                        break;
                    }
                    case "drag":
                    {
                        var home = cur;
                        int fx = (int)Num(req, "fromX"), fy = (int)Num(req, "fromY"), tx = (int)Num(req, "toX"), ty = (int)Num(req, "toY");
                        Glide(fx, fy);
                        Mouse(MOUSEEVENTF_LEFTDOWN);
                        Thread.Sleep(60);
                        for (int i = 1; i <= 24; i++)
                        {
                            double t = i / 24.0;
                            Move((int)Math.Round(fx + (tx - fx) * t), (int)Math.Round(fy + (ty - fy) * t));
                            Thread.Sleep(12);
                        }
                        Thread.Sleep(60);
                        Mouse(MOUSEEVENTF_LEFTUP);
                        if (Bool(req, "restore")) { Thread.Sleep(15); Move(home.X, home.Y); }
                        Reply(id, true);
                        break;
                    }
                    case "scroll":
                    {
                        var home = cur;
                        bool restore = Bool(req, "restore");
                        bool at = req.ContainsKey("x");
                        if (at) { if (restore) { Move(px, py); Thread.Sleep(12); } else Glide(px, py); }
                        double dy = Num(req, "dy"), dx = Num(req, "dx");
                        int n = (int)Math.Round(Math.Max(Math.Abs(dy), Math.Abs(dx)));
                        for (int i = 0; i < Math.Max(1, n); i++)
                        {
                            // Positive dy scrolls down (content moves up), like the macOS helper.
                            if (n > 0 && dy != 0) Mouse(MOUSEEVENTF_WHEEL, (int)Math.Round(-dy / n * 120));
                            if (n > 0 && dx != 0) Mouse(MOUSEEVENTF_HWHEEL, (int)Math.Round(dx / n * 120));
                            Thread.Sleep(16);
                        }
                        if (at && restore) Move(home.X, home.Y);
                        Reply(id, true);
                        break;
                    }
                    case "type":
                        TypeText(Str(req, "text"));
                        Reply(id, true);
                        break;
                    case "keys":
                    {
                        // "ctrl+k down return" or "ctrl+k, down, return": combos separated by spaces or commas.
                        var seq = Str(req, "keys").Split(new[] { ' ', ',' }, StringSplitOptions.RemoveEmptyEntries);
                        foreach (var c in seq) PressCombo(c, true); // all valid, or press nothing
                        foreach (var c in seq) PressCombo(c, false);
                        Reply(id, true);
                        break;
                    }
                    case "windows":
                        Reply(id, true, new Dictionary<string, object> { { "windows", ListWindows() } });
                        break;
                    case "frontmost":
                        Reply(id, true, new Dictionary<string, object> { { "app", Frontmost() }, { "bundleId", "" } });
                        break;
                    case "session":
                    {
                        // The secure desktop (lock screen, UAC prompt) can't be opened for input.
                        var d = OpenInputDesktop(0, false, 0x0100 /* DESKTOP_SWITCHDESKTOP */);
                        bool locked = d == IntPtr.Zero;
                        if (!locked) CloseDesktop(d);
                        Reply(id, true, new Dictionary<string, object> { { "locked", locked }, { "onConsole", true } });
                        break;
                    }
                    case "activity":
                    {
                        var info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO)) };
                        GetLastInputInfo(ref info);
                        double idle = unchecked(GetTickCount() - info.dwTime) / 1000.0;
                        Reply(id, true, new Dictionary<string, object> { { "mouse", idle }, { "keys", idle } });
                        break;
                    }
                    case "capture":
                    {
                        int w = (int)Num(req, "width"), h = (int)Num(req, "height");
                        if (w <= 0 || h <= 0) throw new Exception("capture needs width and height");
                        Capture((int)Num(req, "x"), (int)Num(req, "y"), w, h, Str(req, "file"));
                        Reply(id, true);
                        break;
                    }
                    case "open":
                        Open(Str(req, "name"), Str(req, "target"));
                        Reply(id, true);
                        break;
                    default:
                        Reply(id, false, new Dictionary<string, object> { { "error", "Unknown op " + op } });
                        break;
                }
            }
            catch (Exception e)
            {
                Reply(id, false, new Dictionary<string, object> { { "error", e.Message } });
            }
        }
    }
}
