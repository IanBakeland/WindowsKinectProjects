// Kinect Touch Wall: turns the Kinect's depth image into touches on a wall (or table).
// 1. Capture the empty wall: per pixel its distance and its noise, and the wall itself as a flat plane in 3D
//    (fitted robustly, so the wall's real distance and angle are known, also where single pixels are noisy).
// 2. Per frame: every pixel's height above that plane, measured straight out from the wall (mm), so a slanted
//    Kinect does not make a finger look further from the wall than it is.
// 3. Finger-sized blobs a few mm to a few cm above the wall are fingers. A finger only TOUCHES when its lowest
//    part is right on the wall (ContactMax); a finger that is seen but hovers just above it never draws.
// Pure C# without Kinect types, so it can be tested without a Kinect.
using System;
using System.Collections.Generic;

namespace KinectTouchWall
{
    public class Touch
    {
        public int Id;
        public double U, V;        // smoothed position in the depth image (pixels)
        public int Size;           // pixels
        public int Age;            // frames seen
        public int Missing;        // frames not seen; ends after a short grace
        public double Low;         // mm: how far the lowest part of the finger is from the wall
        public bool Down;          // touching the wall (with hysteresis)
        public int DownFrames;     // frames touching; drawn from 2 on, so one-frame noise never draws
    }

    public class Blob { public double U, V, Low; public int Size; }

    public class TouchDetector
    {
        public const int W = 512, H = 424, N = W * H;
        public const int CaptureFrames = 60;

        // tuning (mm and pixels), set from the sliders
        public int TouchMin = 3;      // below this a pixel is the wall itself (noise floor)
        public int FingerMax = 30;    // a finger is at most this thick
        public int ContactMax = 7;    // the lowest part of a finger must be this close to the wall to touch
        public int HoverMax = 150, MinSize = 10;

        public float[] Surface, Noise;          // mean depth (mm) and its noise per pixel, 0 = unusable
        public bool HasSurface;
        public double SurfaceDistance, SurfaceNoise, SurfaceCoverage, PlaneTilt, PlaneRms;
        public readonly byte[] Class = new byte[N];     // 0 = far / nothing, 1 = hover, 2 = finger, 3 = not the wall / no data
        public readonly float[] Height = new float[N];  // this frame: mm in front of the wall
        public readonly List<Touch> Touches = new List<Touch>();
        public readonly List<Blob> Hovers = new List<Blob>();

        // depth pixel → 3D: x = tx·z, y = ty·z (from the Kinect's own lens table, see SetTable)
        readonly float[] tx = new float[N], ty = new float[N];
        double pa, pb, pc, pk;                   // the wall: z = pa·x + pb·y + pc (mm); pk = 1 / |(pa, pb, -1)|
        readonly bool[] roi = new bool[N], onWall = new bool[N];
        readonly byte[] clean = new byte[N];
        readonly int[] label = new int[N];
        readonly int[] stack = new int[N];
        readonly List<float> heights = new List<float>();
        double[] sum, sumSq;
        int[] count;
        int captured = -1, nextId = 1;

        public TouchDetector()
        {
            // a typical Kinect v2 lens until the real table arrives
            for (int v = 0; v < H; v++)
                for (int u = 0; u < W; u++) { tx[v * W + u] = (float)((u - 255.5) / 365.5); ty[v * W + u] = (float)((211.5 - v) / 365.5); }
            SetQuad(null);
        }

        public void SetTable(float[] x, float[] y)
        {
            bool any = false;
            for (int i = 0; i < N && !any; i += 97) any = x[i] != 0;
            if (!any) return;   // not known yet
            Array.Copy(x, tx, N); Array.Copy(y, ty, N);
        }

        // height of a measured point above the wall, straight out from it (mm, + = towards the camera)
        double HeightOf(int i, double d) { return (pa * tx[i] * d + pb * ty[i] * d + pc - d) * pk; }

        // ─── Capturing the empty wall ────────────────────────────────────────
        public bool Capturing { get { return captured >= 0; } }
        public double CaptureProgress { get { return captured < 0 ? 0 : captured / (double)CaptureFrames; } }

        public void BeginCapture()
        {
            sum = new double[N]; sumSq = new double[N]; count = new int[N];
            captured = 0;
        }

        // returns true when the wall is complete
        public bool AddCaptureFrame(ushort[] depth)
        {
            if (captured < 0) return false;
            for (int i = 0; i < N; i++)
            {
                int d = depth[i];
                if (d == 0) continue;
                sum[i] += d; sumSq[i] += (double)d * d; count[i]++;
            }
            if (++captured < CaptureFrames) return false;

            Surface = new float[N]; Noise = new float[N];
            List<float> noises = new List<float>();
            for (int i = 0; i < N; i++)
            {
                if (count[i] < CaptureFrames * 0.8) continue;   // too often no measurement: unreliable
                double mean = sum[i] / count[i], sd = Math.Sqrt(Math.Max(0, sumSq[i] / count[i] - mean * mean));
                Surface[i] = (float)mean; Noise[i] = (float)sd;
                if (i % 7 == 0) noises.Add((float)sd);
            }
            noises.Sort();
            SurfaceNoise = noises.Count > 0 ? noises[noises.Count / 2] : 0;
            captured = -1;
            sum = sumSq = null; count = null;
            HasSurface = FitWall();
            Touches.Clear();
            return true;
        }

        // ─── The wall as a plane: RANSAC (ignores furniture, floor, a stray arm), then least squares ─
        bool FitWall()
        {
            List<int> pts = new List<int>();
            for (int i = 0; i < N; i++) if (Surface[i] > 0 && roi[i]) pts.Add(i);
            if (pts.Count < 500) return false;
            Random rng = new Random(1);
            double[] best = null;
            int bestIn = -1;
            for (int it = 0; it < 300; it++)
            {
                double[] p = PlaneThrough(pts[rng.Next(pts.Count)], pts[rng.Next(pts.Count)], pts[rng.Next(pts.Count)]);
                if (p == null) continue;
                int inl = 0;
                for (int k = 0; k < pts.Count; k += 13) if (Math.Abs(Residual(p, pts[k])) < 8) inl++;
                if (inl > bestIn) { bestIn = inl; best = p; }
            }
            if (best == null) return false;
            double tol = 8;
            for (int round = 0; round < 3; round++)   // refine on the inliers, tighter each round
            {
                double[] p = LeastSquares(best, pts, tol);
                if (p == null) break;
                best = p;
                double ss = 0; int n = 0;
                foreach (int i in pts) { double r = Residual(best, i); if (Math.Abs(r) < tol) { ss += r * r; n++; } }
                PlaneRms = n > 0 ? Math.Sqrt(ss / n) : 0;
                tol = Math.Max(4, 3 * PlaneRms);
            }
            pa = best[0]; pb = best[1]; pc = best[2];
            pk = 1 / Math.Sqrt(pa * pa + pb * pb + 1);
            PlaneTilt = Math.Acos(pk) * 180 / Math.PI;
            SurfaceDistance = Math.Abs(pc) * pk;
            // a pixel belongs to the wall when its empty-wall depth lies on the plane
            int on = 0, inRoi = 0;
            for (int i = 0; i < N; i++)
            {
                onWall[i] = Surface[i] > 0 && Math.Abs(HeightOf(i, Surface[i])) <= Math.Max(10, 4 * Noise[i]);
                if (roi[i]) { inRoi++; if (onWall[i]) on++; }
            }
            SurfaceCoverage = inRoi > 0 ? on / (double)inRoi : 0;
            return on > 500;
        }

        // distance (mm, straight out) of pixel i's empty-wall point to plane p
        double Residual(double[] p, int i)
        {
            double d = Surface[i];
            return (p[0] * tx[i] * d + p[1] * ty[i] * d + p[2] - d) / Math.Sqrt(p[0] * p[0] + p[1] * p[1] + 1);
        }

        double[] PlaneThrough(int i, int j, int k)
        {
            double[,] m = new double[3, 4];
            int[] id = { i, j, k };
            for (int r = 0; r < 3; r++)
            {
                double d = Surface[id[r]];
                m[r, 0] = tx[id[r]] * d; m[r, 1] = ty[id[r]] * d; m[r, 2] = 1; m[r, 3] = d;
            }
            return Solve3(m);
        }

        double[] LeastSquares(double[] p, List<int> pts, double tol)
        {
            double[,] m = new double[3, 4];
            foreach (int i in pts)
            {
                if (Math.Abs(Residual(p, i)) >= tol) continue;
                double d = Surface[i], x = tx[i] * d, y = ty[i] * d;
                double[] row = { x, y, 1 };
                for (int r = 0; r < 3; r++) { for (int c = 0; c < 3; c++) m[r, c] += row[r] * row[c]; m[r, 3] += row[r] * d; }
            }
            return Solve3(m);
        }

        static double[] Solve3(double[,] m)   // 3 × 3 system with pivoting, last column = right-hand side
        {
            for (int c = 0; c < 3; c++)
            {
                int p = c;
                for (int r = c + 1; r < 3; r++) if (Math.Abs(m[r, c]) > Math.Abs(m[p, c])) p = r;
                if (Math.Abs(m[p, c]) < 1e-9) return null;
                for (int j = 0; j < 4; j++) { double t = m[c, j]; m[c, j] = m[p, j]; m[p, j] = t; }
                for (int r = 0; r < 3; r++)
                {
                    if (r == c) continue;
                    double f = m[r, c] / m[c, c];
                    for (int j = c; j < 4; j++) m[r, j] -= f * m[c, j];
                }
            }
            return new[] { m[0, 3] / m[0, 0], m[1, 3] / m[1, 1], m[2, 3] / m[2, 2] };
        }

        // the wall's depth at every pixel, without holes (for mapping the colour camera's corners onto it)
        public ushort[] WallDepth()
        {
            ushort[] z = new ushort[N];
            for (int i = 0; i < N; i++)
            {
                double den = 1 - pa * tx[i] - pb * ty[i];
                double d = den > 1e-6 ? pc / den : 0;
                z[i] = (ushort)Math.Max(0, Math.Min(8000, d));
            }
            return z;
        }

        // ─── Region of interest: the calibrated quad (depth pixels), or the whole image ─
        public void SetQuad(double[][] quad)
        {
            for (int v = 0; v < H; v++)
                for (int u = 0; u < W; u++)
                    roi[v * W + u] = quad == null || InsideGrown(quad, u, v, 12);
            if (HasSurface) HasSurface = FitWall();   // fit the wall again, only where you draw
        }

        // inside the quad, or within `margin` pixels of it (so touches right at the edge still count)
        static bool InsideGrown(double[][] q, double u, double v, double margin)
        {
            if (Inside(q, u, v)) return true;
            for (int i = 0; i < 4; i++)
            {
                double[] a = q[i], b = q[(i + 1) % 4];
                double dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
                double t = len > 0 ? Math.Max(0, Math.Min(1, ((u - a[0]) * dx + (v - a[1]) * dy) / len)) : 0;
                double ex = a[0] + t * dx - u, ey = a[1] + t * dy - v;
                if (ex * ex + ey * ey <= margin * margin) return true;
            }
            return false;
        }

        public static bool Inside(double[][] q, double u, double v)
        {
            bool c = false;
            for (int i = 0, j = 3; i < 4; j = i++)
                if ((q[i][1] > v) != (q[j][1] > v) && u < (q[j][0] - q[i][0]) * (v - q[i][1]) / (q[j][1] - q[i][1]) + q[i][0]) c = !c;
            return c;
        }

        // ─── Per frame ───────────────────────────────────────────────────────
        public void Process(ushort[] depth)
        {
            if (!HasSurface) { Touches.Clear(); Hovers.Clear(); return; }
            for (int i = 0; i < N; i++)
            {
                int d = depth[i];
                byte c = 0;
                if (!roi[i] || !onWall[i] || d == 0) { c = 3; Height[i] = 0; }
                else
                {
                    double h = HeightOf(i, d);
                    Height[i] = (float)h;
                    double min = Math.Max(TouchMin, 2 * Noise[i] * pk);   // never inside the noise of this pixel
                    if (h >= min && h <= FingerMax) c = 2;
                    else if (h > FingerMax && h <= HoverMax) c = 1;
                }
                Class[i] = c;
            }

            // clean the finger pixels: keep those with at least 6 of 8 finger neighbours. This removes the thin
            // fringe of in-between depths ("flying pixels") around a hand above the wall.
            Array.Clear(clean, 0, N);
            for (int v = 1; v < H - 1; v++)
                for (int u = 1; u < W - 1; u++)
                {
                    int i = v * W + u;
                    if (Class[i] != 2) continue;
                    int n = 0;
                    for (int dv = -1; dv <= 1; dv++)
                        for (int du = -1; du <= 1; du++)
                            if ((du != 0 || dv != 0) && Class[i + dv * W + du] == 2) n++;
                    if (n >= 6) clean[i] = 1;
                }

            List<Blob> fingers = Regions(clean, 1, MinSize, true);
            for (int i = 0; i < N; i++) clean[i] = Class[i] == 1 || Class[i] == 2 ? (byte)1 : (byte)0;
            List<Blob> hovers = Regions(clean, 1, 120, false);
            Hovers.Clear();
            foreach (Blob h in hovers)
            {
                bool nearFinger = false;
                foreach (Blob t in fingers) if (Math.Abs(t.U - h.U) + Math.Abs(t.V - h.V) < 40) nearFinger = true;
                if (!nearFinger) Hovers.Add(h);
            }
            Track(fingers);
        }

        List<Blob> Regions(byte[] mask, byte value, int minSize, bool withLow)
        {
            List<Blob> blobs = new List<Blob>();
            Array.Clear(label, 0, N);
            int next = 1;
            for (int start = 0; start < N; start++)
            {
                if (mask[start] != value || label[start] != 0) continue;
                int top = 0, size = 0;
                double su = 0, sv = 0;
                heights.Clear();
                stack[top++] = start;
                label[start] = next;
                while (top > 0)
                {
                    int p = stack[--top], u = p % W, v = p / W;
                    size++; su += u; sv += v;
                    if (withLow)
                    {
                        // the cleaning removes the finger's edge, which is exactly the part on the wall: measure the
                        // lowest part on the finger pixels before cleaning (the blob plus its raw finger neighbours)
                        heights.Add(Height[p]);
                        for (int dv = -1; dv <= 1; dv++)
                            for (int du = -1; du <= 1; du++)
                            {
                                int q = p + dv * W + du;
                                if (q >= 0 && q < N && mask[q] != value && Class[q] == 2) heights.Add(Height[q]);
                            }
                    }
                    if (u > 0) Push(mask, value, p - 1, next, ref top);
                    if (u < W - 1) Push(mask, value, p + 1, next, ref top);
                    if (v > 0) Push(mask, value, p - W, next, ref top);
                    if (v < H - 1) Push(mask, value, p + W, next, ref top);
                }
                if (size >= minSize)
                {
                    double low = 0;
                    if (withLow) { heights.Sort(); low = heights[(int)(heights.Count * 0.1)]; }   // the lowest part, without single noisy pixels
                    blobs.Add(new Blob { U = su / size, V = sv / size, Size = size, Low = low });
                }
                next++;
            }
            return blobs;
        }

        void Push(byte[] mask, byte value, int q, int id, ref int top)
        {
            if (mask[q] != value || label[q] != 0) return;
            label[q] = id;
            stack[top++] = q;
        }

        // follow fingers over frames: same finger = same ID, so strokes stay continuous
        void Track(List<Blob> blobs)
        {
            bool[] used = new bool[blobs.Count];
            foreach (Touch t in Touches)
            {
                int best = -1;
                double bd = 30 * 30;   // pixels a finger can move between two frames
                for (int i = 0; i < blobs.Count; i++)
                {
                    if (used[i]) continue;
                    double dx = blobs[i].U - t.U, dy = blobs[i].V - t.V, d = dx * dx + dy * dy;
                    if (d < bd) { bd = d; best = i; }
                }
                if (best >= 0)
                {
                    used[best] = true;
                    Blob b = blobs[best];
                    t.U += (b.U - t.U) * 0.6; t.V += (b.V - t.V) * 0.6;   // light smoothing
                    t.Low += (b.Low - t.Low) * 0.6;
                    t.Size = b.Size; t.Age++; t.Missing = 0;
                    UpdateDown(t);
                }
                else t.Missing++;
            }
            Touches.RemoveAll(t => t.Missing > 2);   // a short grace: a flicker does not break the stroke
            for (int i = 0; i < blobs.Count; i++)
            {
                if (used[i]) continue;
                Touch t = new Touch { Id = nextId++, U = blobs[i].U, V = blobs[i].V, Size = blobs[i].Size, Age = 1, Low = blobs[i].Low };
                UpdateDown(t);
                Touches.Add(t);
            }
        }

        // touching starts at ContactMax and only ends a few mm higher, so a stroke does not break on noise
        void UpdateDown(Touch t)
        {
            if (!t.Down && t.Low <= ContactMax) { t.Down = true; t.DownFrames = 0; }
            else if (t.Down && t.Low > ContactMax + 4) t.Down = false;
            if (t.Down) t.DownFrames++;
        }
    }

    // ─── 4 corners: depth image → drawing coordinates (0..1) ──────────────
    public static class Homography
    {
        // h maps (u, v) to (x, y): x = (h0 u + h1 v + h2) / (h6 u + h7 v + 1), y = (h3 u + h4 v + h5) / (...)
        public static double[] Solve(double[][] src, double[][] dst)
        {
            double[,] a = new double[8, 9];
            for (int i = 0; i < 4; i++)
            {
                double u = src[i][0], v = src[i][1], x = dst[i][0], y = dst[i][1];
                double[] r1 = { u, v, 1, 0, 0, 0, -u * x, -v * x, x };
                double[] r2 = { 0, 0, 0, u, v, 1, -u * y, -v * y, y };
                for (int j = 0; j < 9; j++) { a[2 * i, j] = r1[j]; a[2 * i + 1, j] = r2[j]; }
            }
            for (int c = 0; c < 8; c++)   // Gaussian elimination with pivoting
            {
                int p = c;
                for (int r = c + 1; r < 8; r++) if (Math.Abs(a[r, c]) > Math.Abs(a[p, c])) p = r;
                if (Math.Abs(a[p, c]) < 1e-12) return null;
                for (int j = 0; j < 9; j++) { double t = a[c, j]; a[c, j] = a[p, j]; a[p, j] = t; }
                for (int r = 0; r < 8; r++)
                {
                    if (r == c) continue;
                    double f = a[r, c] / a[c, c];
                    for (int j = c; j < 9; j++) a[r, j] -= f * a[c, j];
                }
            }
            double[] h = new double[8];
            for (int i = 0; i < 8; i++) h[i] = a[i, 8] / a[i, i];
            return h;
        }

        public static void Map(double[] h, double u, double v, out double x, out double y)
        {
            double w = h[6] * u + h[7] * v + 1;
            x = (h[0] * u + h[1] * v + h[2]) / w;
            y = (h[3] * u + h[4] * v + h[5]) / w;
        }
    }
}
