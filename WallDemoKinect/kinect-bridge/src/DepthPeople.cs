// Finds people in the depth image the moment they step into view. The Kinect's own skeleton tracking needs
// about a second of someone facing the sensor before it reports them, and often never locks on to a person
// seen from the side or half out of the picture: exactly the people walking past the wall. The depth image
// has them in the first frame.
//
// How: the empty room is the farthest depth ever seen per pixel (people are always in front of it). Pixels
// clearly in front of it that are not a tracked skeleton already (body index) are projected onto the floor
// in 10 cm cells, and touching cells are one person. Seen from above, a whole body is one patch, whatever
// its pose, and two people at different distances stay apart.
// No Kinect types in here, so --selftest can check it without a sensor.
using System;

namespace KinectBridge
{
    public sealed class DepthPeople
    {
        public const int W = 512, H = 424;   // the Kinect v2 depth sensor's fixed resolution
        const int STEP = 4;                   // every 4th pixel each way (128 x 106): plenty for whole people
        const int GW = W / STEP, GH = H / STEP;
        const float CELL = 0.1f, XMAX = 4f, ZMIN = 0.5f, ZMAX = 5f;   // floor grid (m); the sensor sees 0.5-4.5 m
        const int CX = (int)(2 * XMAX / CELL), CZ = (int)((ZMAX - ZMIN) / CELL);
        // ponytail: pinhole lens with the typical Kinect v2 intrinsics; the per-device table from the
        // CoordinateMapper is a few cm more exact at the image edges, which the 10 cm cells do not need.
        const float FX = 365f, PX = 256f, PY = 212f;
        const float SAMPLE_AREA = STEP * STEP / (FX * FX);   // m² one sample covers at 1 m (grows with distance²)

        // Tuning (rebuild after a change; the debug view shows every person the bridge finds).
        const float MinCell = 0.004f;      // m² of surface in one floor cell before it counts: drops noise
        const float MinPerson = 0.12f;     // m² of visible surface: about a torso (a whole person is 0.5-0.9)
        const int AbsorbFrames = 30 * 30;  // untracked and in the same place for 30 s: part of the room now

        public struct Blob { public float X, Y, Z, U, V, Area; }
        public readonly Blob[] Blobs = new Blob[16];
        public int Count;

        readonly ushort[] bg = new ushort[GW * GH];        // the empty room (mm), 0 = not seen yet
        readonly ushort[] closeFor = new ushort[GW * GH];  // frames a sample has been in front of the room
        readonly float[] area = new float[CX * CZ], sx = new float[CX * CZ], sy = new float[CX * CZ],
            sz = new float[CX * CZ], su = new float[CX * CZ], sv = new float[CX * CZ];
        readonly bool[] done = new bool[CX * CZ];
        readonly int[] stack = new int[CX * CZ];

        // depth: mm per pixel, 0 = no reading. bodyIndex: 255 where no tracked skeleton is (null = none).
        public void Process(ushort[] depth, byte[] bodyIndex)
        {
            Array.Clear(area, 0, area.Length); Array.Clear(sx, 0, sx.Length); Array.Clear(sy, 0, sy.Length);
            Array.Clear(sz, 0, sz.Length); Array.Clear(su, 0, su.Length); Array.Clear(sv, 0, sv.Length);
            Array.Clear(done, 0, done.Length);

            for (int gy = 0; gy < GH; gy++)
            {
                for (int gx = 0; gx < GW; gx++)
                {
                    int g = gy * GW + gx, i = gy * STEP * W + gx * STEP;
                    int d = depth[i], b = bg[g];
                    if (d == 0) continue;   // no reading: too near, too far, or a black or shiny surface
                    if (d >= b) { bg[g] = (ushort)d; closeFor[g] = 0; continue; }   // the room, or farther: learn it
                    // Depth noise is about 1 % of the distance; a tracked skeleton is reported by the Kinect itself.
                    if (b - d < Math.Max(150, b / 25) || (bodyIndex != null && bodyIndex[i] != 255)) { closeFor[g] = 0; continue; }
                    // A chair or a stand placed in the room becomes part of it (when it is moved away again,
                    // the far reading behind it is learnt at once by the line above).
                    if (++closeFor[g] >= AbsorbFrames) { bg[g] = (ushort)d; closeFor[g] = 0; continue; }

                    float z = d * 0.001f, x = (gx * STEP - PX) / FX * z, y = (PY - gy * STEP) / FX * z;
                    int cx = (int)((x + XMAX) / CELL), cz = (int)((z - ZMIN) / CELL);
                    if (cx < 0 || cx >= CX || cz < 0 || cz >= CZ) continue;
                    int c = cz * CX + cx;
                    float a = z * z * SAMPLE_AREA;
                    area[c] += a; sx[c] += a * x; sy[c] += a * y; sz[c] += a * z; su[c] += a * gx; sv[c] += a * gy;
                }
            }

            // Touching floor cells (8 neighbours) are one person: flood fill with a reused stack.
            Count = 0;
            for (int c0 = 0; c0 < area.Length; c0++)
            {
                if (done[c0] || area[c0] < MinCell) continue;
                float A = 0, X = 0, Y = 0, Z = 0, U = 0, V = 0;
                int n = 0;
                stack[n++] = c0; done[c0] = true;
                while (n > 0)
                {
                    int c = stack[--n];
                    A += area[c]; X += sx[c]; Y += sy[c]; Z += sz[c]; U += su[c]; V += sv[c];
                    int cx = c % CX, cz = c / CX;
                    for (int dz = -1; dz <= 1; dz++)
                    {
                        for (int dx = -1; dx <= 1; dx++)
                        {
                            int nx = cx + dx, nz = cz + dz;
                            if (nx < 0 || nx >= CX || nz < 0 || nz >= CZ) continue;
                            int nc = nz * CX + nx;
                            if (done[nc] || area[nc] < MinCell) continue;
                            done[nc] = true; stack[n++] = nc;
                        }
                    }
                }
                if (A < MinPerson || Count == Blobs.Length) continue;
                Blob bl;
                bl.X = X / A; bl.Y = Y / A; bl.Z = Z / A; bl.Area = A;
                bl.U = U / A * STEP / W; bl.V = V / A * STEP / H;
                Blobs[Count++] = bl;
            }
        }

        // KinectBridge.exe --selftest: a person walks in from the edge of the picture, the skeleton takes over,
        // then is lost again. Needs no Kinect; output in Dutch, like the rest of the console.
        public static bool SelfTest()
        {
            DepthPeople dp = new DepthPeople();
            Tracker tr = new Tracker();
            ushort[] depth = new ushort[W * H];
            Tracker.Skel[] skel = new Tracker.Skel[1];
            bool ok = true;
            double t = 0;
            Tracker.Track k;

            Fill(depth, -1, 0);   // the empty room: a wall at 4 m
            dp.Process(depth, null); tr.Update(t, skel, 0, dp.Blobs, dp.Count);
            ok &= Check(dp.Count == 0, "lege ruimte: niemand");

            // half a person at the left edge of the picture, 2 m away: found in the first frame,
            // reported from the second (one frame alone could be noise)
            Fill(depth, 0, 30);
            t += 1 / 30.0; dp.Process(depth, null); tr.Update(t, skel, 0, dp.Blobs, dp.Count);
            ok &= Check(dp.Count == 1, "persoon aan de rand gevonden in het eerste frame (" + dp.Count + ")");
            t += 1 / 30.0; dp.Process(depth, null); tr.Update(t, skel, 0, dp.Blobs, dp.Count);
            k = tr.Tracks[0];
            ok &= Check(k.Reported, "doorgestuurd vanaf het tweede frame");
            float x0 = k.X;

            // the skeleton locks on 10 cm away: same slot, and no jump
            skel[0].Id = 42; skel[0].X = x0 + 0.1f; skel[0].Z = k.Z + 0.1f;
            t += 1 / 30.0; tr.Update(t, skel, 1, dp.Blobs, 0);
            ok &= Check(k.Reported && k.Body == 42 && Math.Abs(k.X - x0) < 0.01f, "skelet neemt over zonder sprong");
            for (int i = 0; i < 60; i++) { t += 1 / 30.0; tr.Update(t, skel, 1, dp.Blobs, 0); }
            ok &= Check(Math.Abs(k.X - skel[0].X) < 0.01f, "volgt daarna precies het skelet");

            // the skeleton is lost (turned away): the depth image keeps the same slot
            t += 1 / 30.0; dp.Process(depth, null); tr.Update(t, skel, 0, dp.Blobs, dp.Count);
            ok &= Check(tr.Tracks[0].Reported && tr.Tracks[0].Body == 0, "diepte houdt de persoon vast als het skelet wegvalt");
            bool second = false;
            for (int i = 1; i < Tracker.SLOTS; i++) second |= tr.Tracks[i].Live;
            ok &= Check(!second, "geen tweede persoon");

            // they leave: the slot frees up
            Fill(depth, -1, 0);
            for (int i = 0; i < 15; i++) { t += 1 / 30.0; dp.Process(depth, null); tr.Update(t, skel, 0, dp.Blobs, dp.Count); }
            ok &= Check(!tr.Tracks[0].Live, "slot vrij nadat de persoon weggaat");

            Console.WriteLine(ok ? "OK: alle controles geslaagd" : "MISLUKT");
            return ok;
        }

        // A wall at 4 m, and from column x0 a 2 m-near person (x0 < 0: nobody) `wide` pixels wide.
        static void Fill(ushort[] depth, int x0, int wide)
        {
            for (int y = 0; y < H; y++)
                for (int x = 0; x < W; x++)
                    depth[y * W + x] = (ushort)(x0 >= 0 && x >= x0 && x < x0 + wide && y > 60 && y < 400 ? 2000 : 4000);
        }

        static bool Check(bool ok, string what)
        {
            Console.WriteLine((ok ? "  ok    " : "  FOUT  ") + what);
            return ok;
        }
    }

    // Keeps each person in the same slot (0-5) from the first depth frame on, and lets the Kinect's skeleton
    // take over once it has locked on: steadier, and it keeps apart two people standing close together.
    // When the source changes, the difference is kept as an offset that fades out, because a jump in position
    // would read as a burst of speed on the wall: a gust of wind out of nothing.
    public sealed class Tracker
    {
        public const int SLOTS = 6;                 // the wall reserves slot 6 for the mouse
        const float MatchDistance = 0.7f;           // m over the floor between frames: still the same person
        const float Halo = 0.4f;                    // m: depth leftovers this near a skeleton are that person (an arm, a bag)
        const float Handover = 0.4f;                // s for the jump between depth and skeleton position to fade
        const double Keep = 0.3;                    // s a person may drop out before their slot is freed

        public struct Skel { public ulong Id; public float X, Y, Z, U, V; public bool HasUV; }

        public sealed class Track
        {
            public bool Live, Seen;
            public long Id;
            public ulong Body;          // the skeleton's tracking id, 0 = depth only
            public float X, Y, Z, U, V; // camera space (m); u, v in the depth image (0..1)
            public bool HasUV;
            public int Frames;          // frames seen since it started
            public int Source;          // 1 = skeleton, 2 = depth
            public double LastSeen, FreedAt;
            public float Ox, Oy, Oz;    // where it was minus where the current source says
            // a skeleton at once; depth from its second frame, so a single noisy frame never reaches the wall
            public bool Reported { get { return Live && Seen && (Source == 1 || Frames >= 2); } }
        }

        public readonly Track[] Tracks = new Track[SLOTS];
        long nextId = 1;
        double lastT = -1;

        public Tracker() { for (int i = 0; i < SLOTS; i++) Tracks[i] = new Track(); }

        public void Update(double t, Skel[] skels, int nSkels, DepthPeople.Blob[] blobs, int nBlobs)
        {
            double dt = lastT < 0 ? 0 : Math.Min(0.5, Math.Max(0, t - lastT));
            lastT = t;
            float fade = (float)Math.Exp(-dt / Handover);
            foreach (Track k in Tracks) k.Seen = false;

            // 1. skeletons the Kinect already tracked last frame
            for (int i = 0; i < nSkels; i++)
            {
                foreach (Track k in Tracks)
                    if (k.Live && !k.Seen && k.Body == skels[i].Id) { Put(k, 1, skels[i].X, skels[i].Y, skels[i].Z, skels[i].U, skels[i].V, skels[i].HasUV, fade, t); break; }
            }
            // whoever is left has no skeleton (any more): the depth image or a new skeleton may take them over
            foreach (Track k in Tracks) if (!k.Seen) k.Body = 0;
            // 2. new skeletons: usually someone the depth image found earlier
            for (int i = 0; i < nSkels; i++)
            {
                bool had = false;
                foreach (Track k in Tracks) if (k.Seen && k.Body == skels[i].Id) had = true;
                if (had) continue;
                Track m = Nearest(skels[i].X, skels[i].Z, MatchDistance);
                if (m == null) m = Start();
                if (m == null) continue;   // all slots in use
                m.Body = skels[i].Id;
                Put(m, 1, skels[i].X, skels[i].Y, skels[i].Z, skels[i].U, skels[i].V, skels[i].HasUV, fade, t);
            }
            // 3. people only the depth image sees
            for (int i = 0; i < nBlobs; i++)
            {
                DepthPeople.Blob b = blobs[i];
                bool halo = false;
                foreach (Track k in Tracks)
                    if (k.Seen && k.Source == 1 && Dist(k, b.X, b.Z) < Halo) halo = true;
                if (halo) continue;
                Track m = Nearest(b.X, b.Z, MatchDistance);
                if (m == null) m = Start();
                if (m == null) continue;
                Put(m, 2, b.X, b.Y, b.Z, b.U, b.V, true, fade, t);
            }
            foreach (Track k in Tracks)
                if (k.Live && !k.Seen && t - k.LastSeen > Keep) { k.Live = false; k.FreedAt = t; }
        }

        static void Put(Track k, int source, float x, float y, float z, float u, float v, bool hasUV, float fade, double t)
        {
            if (k.Frames == 0) { k.Ox = 0; k.Oy = 0; k.Oz = 0; }
            else if (source != k.Source) { k.Ox = k.X - x; k.Oy = k.Y - y; k.Oz = k.Z - z; }
            else { k.Ox *= fade; k.Oy *= fade; k.Oz *= fade; }
            k.Source = source;
            k.X = x + k.Ox; k.Y = y + k.Oy; k.Z = z + k.Oz;
            k.U = u; k.V = v; k.HasUV = hasUV;
            k.Seen = true; k.Frames++; k.LastSeen = t;
        }

        Track Nearest(float x, float z, float max)
        {
            Track best = null;
            foreach (Track k in Tracks)
            {
                if (!k.Live || k.Seen) continue;
                float d = Dist(k, x, z);
                if (d < max) { max = d; best = k; }
            }
            return best;
        }

        // the slot that has been free the longest, so the wall has finished fading out whoever was there before
        Track Start()
        {
            Track best = null;
            foreach (Track k in Tracks)
                if (!k.Live && (best == null || k.FreedAt < best.FreedAt)) best = k;
            if (best == null) return null;
            best.Live = true; best.Seen = false; best.Frames = 0; best.Source = 0; best.Body = 0; best.Id = nextId++;
            return best;
        }

        static float Dist(Track k, float x, float z) { return (float)Math.Sqrt((k.X - x) * (k.X - x) + (k.Z - z) * (k.Z - z)); }
    }
}
