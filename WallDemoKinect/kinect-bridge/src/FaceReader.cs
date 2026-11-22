// Kinect Bridge: face tracking per person (head rotation and expressions) as JSON.
// Optional: if the Face files are missing it switches itself off and the rest keeps working.
using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using System.Text;
using Microsoft.Kinect;
using Microsoft.Kinect.Face;

namespace KinectBridge
{
    public class FaceReader
    {

        // typed as object so this class loads even when the Face DLL is missing (only methods touch Face types)
        object[] sources, readers;
        string[] json;

        public static FaceReader TryCreate(KinectSensor sensor, int count, out string note)
        {
            try { note = ""; return Create(sensor, count); }
            catch (Exception ex)
            {
                note = "zet Microsoft.Kinect.Face.dll, Kinect20.Face.dll en de map NuiDatabase naast KinectBridge.exe (build.bat doet dat). " + ex.Message;
                return null;
            }
        }

        // separate method: when the Face DLL is missing the load error happens here, inside TryCreate's try
        [MethodImpl(MethodImplOptions.NoInlining)]
        static FaceReader Create(KinectSensor sensor, int count)
        {
            FaceFrameFeatures features =
                FaceFrameFeatures.RotationOrientation | FaceFrameFeatures.FaceEngagement | FaceFrameFeatures.Glasses |
                FaceFrameFeatures.Happy | FaceFrameFeatures.LeftEyeClosed | FaceFrameFeatures.RightEyeClosed |
                FaceFrameFeatures.LookingAway | FaceFrameFeatures.MouthMoved | FaceFrameFeatures.MouthOpen;
            FaceReader f = new FaceReader();
            f.sources = new object[count];
            f.readers = new object[count];
            f.json = new string[count];
            for (int i = 0; i < count; i++)
            {
                int index = i;
                FaceFrameSource source = new FaceFrameSource(sensor, 0, features);
                FaceFrameReader reader = source.OpenReader();
                reader.FrameArrived += delegate(object s, FaceFrameArrivedEventArgs e) { f.OnFace(index, e); };
                f.sources[i] = source;
                f.readers[i] = reader;
            }
            return f;
        }

        void OnFace(int i, FaceFrameArrivedEventArgs e)
        {
            using (FaceFrame frame = e.FrameReference.AcquireFrame())
            {
                if (frame == null) return;
                json[i] = frame.IsTrackingIdValid && frame.FaceFrameResult != null ? ToJson(frame.FaceFrameResult) : null;
            }
        }

        public void Update(Body[] bodies)
        {
            for (int i = 0; i < sources.Length && i < bodies.Length; i++)
            {
                Body b = bodies[i];
                if (b != null && b.IsTracked)
                {
                    FaceFrameSource source = (FaceFrameSource)sources[i];
                    if (source.TrackingId != b.TrackingId) { source.TrackingId = b.TrackingId; json[i] = null; }
                }
                else json[i] = null;
            }
        }

        public string Json(int i) { return i < json.Length ? json[i] : null; }

        static string ToJson(FaceFrameResult r)
        {
            Vector4 q = r.FaceRotationQuaternion;
            double x = q.X, y = q.Y, z = q.Z, w = q.W;
            double pitch = Math.Atan2(2 * (y * z + w * x), w * w - x * x - y * y + z * z) * 180 / Math.PI;
            double yaw = Math.Asin(Math.Max(-1, Math.Min(1, 2 * (w * y - x * z)))) * 180 / Math.PI;
            double roll = Math.Atan2(2 * (x * y + w * z), w * w + x * x - y * y - z * z) * 180 / Math.PI;
            StringBuilder sb = new StringBuilder("{\"pitch\":");
            sb.Append(Program.N(pitch, "0.0")).Append(",\"yaw\":").Append(Program.N(yaw, "0.0")).Append(",\"roll\":").Append(Program.N(roll, "0.0"));
            if (r.FaceProperties != null)
                foreach (KeyValuePair<FaceProperty, DetectionResult> kv in r.FaceProperties)
                {
                    string name = kv.Key.ToString();
                    sb.Append(",\"").Append(char.ToLowerInvariant(name[0])).Append(name.Substring(1)).Append("\":")
                      .Append(Program.Str(kv.Value.ToString().ToLowerInvariant()));
                }
            return sb.Append('}').ToString();
        }
    }
}
