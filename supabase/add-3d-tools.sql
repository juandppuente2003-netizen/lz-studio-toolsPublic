-- Alta de las herramientas 3D en el catálogo (se pueden activar o desactivar desde el panel). No cambia usuarios ni permisos.
insert into public.lz_tools(id,name,enabled) values ('caps3d','Gorras 3D',true),('capphoto','Gorra de frente',true),('tumbler3d','Termos 3D',true) on conflict(id) do nothing;
