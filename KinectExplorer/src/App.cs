// Kinect v2 Explorer: entry point.
using System;
using System.Windows;

namespace KinectExplorer
{
    public static class Program
    {
        [STAThread]
        public static void Main()
        {
            Application app = new Application();
            app.DispatcherUnhandledException += delegate(object s, System.Windows.Threading.DispatcherUnhandledExceptionEventArgs e)
            {
                MessageBox.Show(e.Exception.ToString(), "Kinect Explorer: fout");
                e.Handled = true;
            };
            app.Run(new MainWindow());
        }
    }
}
