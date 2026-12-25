// Event-driven Win32 geometry. Sample only the primary mouse button and cursor during an active desktop drag.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class WindowGeometry {
    struct Rect { public int left, top, right, bottom; }
    delegate bool Visit(IntPtr hwnd, IntPtr param);
    delegate void Changed(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time);
    [DllImport("user32")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern bool SetProcessDPIAware();
    [DllImport("user32")] static extern bool EnumWindows(Visit visit, IntPtr param);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32")] static extern IntPtr GetShellWindow();
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flag);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);
    [DllImport("user32")] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr mod, Changed callback, uint process, uint thread, uint flags);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out Rect rect, int size);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
    static readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 16 };
    static readonly Changed handler = OnChange;
    static string previous;
    static void OnChange(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time) {
        if (type >= 0x8000 && (obj != 0 || child != 0 || (type != 0x8001 && GetAncestor(hwnd, 2) != hwnd))) return;
        if (!timer.Enabled) timer.Start();
    }
    static void Snapshot() {
        timer.Stop();
        var output = new StringBuilder();
        var desktop = GetShellWindow();
        EnumWindows(delegate(IntPtr h, IntPtr unused) {
            if (h == desktop || !IsWindowVisible(h) || (GetWindowLong(h, -20) & 0x80) != 0) return true;
            int cloaked;
            if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
            Rect r;
            if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) return true;
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            output.Append(unchecked((uint)h.ToInt64())).Append(',').Append(pid).Append(',')
                .Append(r.left).Append(',').Append(r.top).Append(',').Append(r.right-r.left).Append(',')
                .Append(r.bottom-r.top).Append(',').Append(IsIconic(h) ? 1 : IsZoomed(h) ? 2 : 0).Append(';');
            return output.Length < 65536;
        }, IntPtr.Zero);
        string line = output.ToString();
        if (line != previous) { Console.WriteLine(line); previous = line; }
    }
    [DllImport("user32")] static extern short GetAsyncKeyState(int key);
    static readonly System.Windows.Forms.Timer dragTimer = new System.Windows.Forms.Timer { Interval = 16 };
    static int dragId, primaryKey, lastX, lastY;
    static void SampleDrag() {
        bool held = GetAsyncKeyState(primaryKey) < 0;
        var point = Cursor.Position;
        if (held && dragTimer.Enabled && point.X == lastX && point.Y == lastY) return;
        lastX = point.X;
        lastY = point.Y;
        // A quick click may already be over before the first sample. Leave it to Chromium.
        var phase = held ? "held" : dragTimer.Enabled ? "up" : "idle";
        Console.WriteLine("drag:{0}:{1}:{2}:{3}", dragId, phase, point.X, point.Y);
        if (held) dragTimer.Start(); else dragTimer.Stop();
    }
    static void TrackDrag(int id) {
        dragTimer.Stop();
        if (id <= 0) return;
        dragId = id;
        primaryKey = SystemInformation.MouseButtonsSwapped ? 2 : 1;
        SampleDrag();
    }
    static void Main() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
        // The child's stdin closes even if the Electron main process exits unexpectedly.
        var dispatcher = new Control();
        dispatcher.CreateControl();
        dragTimer.Tick += delegate { SampleDrag(); };
        new Thread(() => {
            string line;
            while ((line = Console.ReadLine()) != null) {
                int id;
                if (int.TryParse(line, out id)) dispatcher.BeginInvoke(new Action<int>(TrackDrag), id);
            }
            Environment.Exit(0);
        }) { IsBackground = true }.Start();
        timer.Tick += delegate { Snapshot(); };
        foreach (uint ev in new uint[] {3, 11, 0x16, 0x17, 0x8001, 0x8002, 0x8003, 0x8004, 0x800B, 0x8017, 0x8018})
            SetWinEventHook(ev, ev, IntPtr.Zero, handler, 0, 0, 2);
        Snapshot();
        Application.Run();
    }
}
