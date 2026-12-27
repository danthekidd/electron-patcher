param(
    [Parameter(Mandatory = $true)]
    [string]$ExecutablePath
)

$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class ExecutableIconResources
{
    private const uint LoadLibraryAsDataFile = 0x2;
    private const uint LoadLibraryAsImageResource = 0x20;
    private const int ErrorResourceTypeNotFound = 1813;
    private const int ErrorResourceNameNotFound = 1814;

    [UnmanagedFunctionPointer(CallingConvention.Winapi, CharSet = CharSet.Unicode)]
    private delegate bool EnumResourceNamesCallback(IntPtr module, IntPtr type, IntPtr name, IntPtr parameter);

    [UnmanagedFunctionPointer(CallingConvention.Winapi, CharSet = CharSet.Unicode)]
    private delegate bool EnumResourceLanguagesCallback(IntPtr module, IntPtr type, IntPtr name, ushort language, IntPtr parameter);

    private sealed class ResourceName
    {
        public IntPtr Id;
        public string Name;
        public bool IsId;
    }

    private sealed class IconResource
    {
        public int Type;
        public ResourceName Name;
        public ushort Language;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr LoadLibraryEx(string fileName, IntPtr file, uint flags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool FreeLibrary(IntPtr module);

    [DllImport("kernel32.dll", EntryPoint = "EnumResourceNamesW", SetLastError = true)]
    private static extern bool EnumResourceNames(IntPtr module, IntPtr type, EnumResourceNamesCallback callback, IntPtr parameter);

    [DllImport("kernel32.dll", EntryPoint = "EnumResourceLanguagesW", SetLastError = true)]
    private static extern bool EnumResourceLanguages(IntPtr module, IntPtr type, IntPtr name, EnumResourceLanguagesCallback callback, IntPtr parameter);

    [DllImport("kernel32.dll", EntryPoint = "BeginUpdateResourceW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr BeginUpdateResource(string fileName, bool deleteExistingResources);

    [DllImport("kernel32.dll", EntryPoint = "UpdateResourceW", SetLastError = true)]
    private static extern bool UpdateResource(IntPtr update, IntPtr type, IntPtr name, ushort language, IntPtr data, uint size);

    [DllImport("kernel32.dll", EntryPoint = "EndUpdateResourceW", SetLastError = true)]
    private static extern bool EndUpdateResource(IntPtr update, bool discard);

    [DllImport("kernel32.dll")]
    private static extern void SetLastError(uint error);

    public static int Remove(string fileName)
    {
        IntPtr module = LoadLibraryEx(fileName, IntPtr.Zero, LoadLibraryAsDataFile | LoadLibraryAsImageResource);
        if (module == IntPtr.Zero)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not open executable resources");

        var resources = new List<IconResource>();
        try
        {
            foreach (int typeId in new[] { 14, 3 })
            {
                IntPtr type = new IntPtr(typeId);
                var names = new List<ResourceName>();
                EnumResourceNamesCallback nameCallback = (hModule, hType, name, parameter) =>
                {
                    bool isId = (name.ToInt64() >> 16) == 0;
                    names.Add(new ResourceName {
                        IsId = isId,
                        Id = isId ? name : IntPtr.Zero,
                        Name = isId ? null : Marshal.PtrToStringUni(name)
                    });
                    return true;
                };

                SetLastError(0);
                if (!EnumResourceNames(module, type, nameCallback, IntPtr.Zero))
                {
                    int error = Marshal.GetLastWin32Error();
                    if (error != ErrorResourceTypeNotFound && error != ErrorResourceNameNotFound)
                        throw new Win32Exception(error, "Could not enumerate executable icon resources");
                }

                foreach (ResourceName resourceName in names)
                {
                    IntPtr namePointer = resourceName.IsId
                        ? resourceName.Id
                        : Marshal.StringToHGlobalUni(resourceName.Name);
                    try
                    {
                        EnumResourceLanguagesCallback languageCallback = (hModule, hType, hName, language, parameter) =>
                        {
                            resources.Add(new IconResource { Type = typeId, Name = resourceName, Language = language });
                            return true;
                        };

                        SetLastError(0);
                        if (!EnumResourceLanguages(module, type, namePointer, languageCallback, IntPtr.Zero))
                        {
                            int error = Marshal.GetLastWin32Error();
                            if (error != ErrorResourceNameNotFound)
                                throw new Win32Exception(error, "Could not enumerate executable icon languages");
                        }
                    }
                    finally
                    {
                        if (!resourceName.IsId)
                            Marshal.FreeHGlobal(namePointer);
                    }
                }
            }
        }
        finally
        {
            FreeLibrary(module);
        }

        if (resources.Count == 0)
            return 0;

        IntPtr update = BeginUpdateResource(fileName, false);
        if (update == IntPtr.Zero)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not update executable resources");

        try
        {
            foreach (IconResource resource in resources)
            {
                IntPtr namePointer = resource.Name.IsId
                    ? resource.Name.Id
                    : Marshal.StringToHGlobalUni(resource.Name.Name);
                try
                {
                    if (!UpdateResource(update, new IntPtr(resource.Type), namePointer, resource.Language, IntPtr.Zero, 0))
                        throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not remove an executable icon resource");
                }
                finally
                {
                    if (!resource.Name.IsId)
                        Marshal.FreeHGlobal(namePointer);
                }
            }

            if (!EndUpdateResource(update, false))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not save executable resource changes");
        }
        catch
        {
            EndUpdateResource(update, true);
            throw;
        }

        return resources.Count;
    }
}
"@

$resolvedExecutablePath = (Resolve-Path -LiteralPath $ExecutablePath).Path
$removedCount = [ExecutableIconResources]::Remove($resolvedExecutablePath)
Write-Output "Removed $removedCount embedded icon resource(s) from $resolvedExecutablePath"
