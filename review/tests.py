"""Isolated test database. Real public seed, membership, session and CSRF flows."""
from contextlib import closing
from copy import deepcopy
from datetime import timedelta
from gzip import decompress
from hashlib import sha256
from io import BytesIO, StringIO
import json
import struct
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
from zipfile import ZipFile

from django.conf import settings
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import CommandError, call_command
from django.db import transaction
from django.test import TestCase, Client
from django.utils import timezone
from django_tasks_db.models import DBTaskResult

from .fixtures import SAMPLES
from . import ingest
from .models import MapService, Membership, Project, Scene, Version


def seed():
    client = Client(enforce_csrf_checks=True)
    csrf = client.get('/api/session').json()['csrf']
    r = client.post('/api/workspaces', {'sample':'Architectural'}, HTTP_X_CSRFTOKEN=csrf)
    if r.status_code != 201:
        raise AssertionError(f'Cannot seed project, HTTP {r.status_code}')
    data = r.json()
    client.defaults['HTTP_X_CSRFTOKEN'] = data['csrf']
    return client, '/api/projects/' + data['project'] + '/', data['model']


def upload(name='Architectural'):
    path = settings.LAB / 'samples' / (name + '.ifc')
    return SimpleUploadedFile(path.name, path.read_bytes())


def streamed(response):
    with closing(response):
        return b''.join(response.streaming_content)


class TrialBackupTests(TestCase):
    def test_restore_only_into_fresh_trial(self):
        temp = Path(self.enterContext(TemporaryDirectory(dir=settings.LAB)))
        archive = temp / "acceptance.zip"
        output = StringIO()

        # Discard the source DB rows at this test savepoint. The new trial
        # receives only the ZIP, not the old media root, membership or session.
        with transaction.atomic(), self.settings(MEDIA_ROOT=temp / "source"):
            client, url, info = seed()
            source = url.split("/")[-2]
            doc = {"format":"nbim2.study/1", "name":"结构复核", "rules":[],
                   "instances":[{"id":str(uuid4()), "version":info["version"], "position":[0,0,0], "yaw":0}]}
            scene = client.post(url+"scenes", doc, content_type="application/json", HTTP_X_SCENE_WRITE=str(uuid4())).json()
            self.assertIsNotNone(Scene.objects.get(pk=scene["id"]).creation_request)
            call_command("lab_backup", "save", source, str(archive), stdout=output)
            with self.assertRaises(CommandError):
                call_command("lab_backup", "save", source, str(archive), stdout=output)
            transaction.set_rollback(True)

        with self.settings(LAB=temp, MEDIA_ROOT=temp / "private"):
            target = Client()
            project = target.post("/api/workspaces", {"sample":"empty"}).json()["project"]
            self.assertNotEqual(project, source)
            call_command("lab_backup", "restore", project, str(archive), stdout=output)
            with self.assertRaises(CommandError):
                call_command("lab_backup", "restore", project, str(archive), stdout=output)
            root = f"/api/projects/{project}/"
            self.assertEqual(target.get(root+"scenes/"+scene["id"]).json(), scene)
            self.assertIsNone(Scene.objects.get(pk=scene["id"]).creation_request)
            self.assertEqual(target.get(root).json()["models"][0]["sourceName"], "Architectural.ifc")
            raw = streamed(target.get(root+"versions/"+info["version"]+"/source.ifc"))
            self.assertEqual(sha256(raw).hexdigest(), SAMPLES["Architectural"])
            self.assertEqual(Membership.objects.count(), 1)
            self.assertEqual(target.get(url).status_code, 404)


class IsolatedWorkspaceTests(TestCase):
    def setUp(self):
        temp = self.enterContext(TemporaryDirectory(dir=settings.LAB))
        self.enterContext(self.settings(MEDIA_ROOT=Path(temp)))
        self.browser, self.root, self.model = seed()
        self.doc = {'format':'nbim2.study/1','name':'模型一','rules':[],
                    'instances':[{'id':str(uuid4()),'version':self.model['version'],
                                  'position':[1,2.375,-5],'yaw':90}]}
        self.parts = self.root + 'versions/' + self.model['version'] + '/'

    def save(self):
        r = self.browser.post(self.root+'scenes', self.doc, content_type='application/json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.json()['document'], self.doc)
        return 'scenes/' + r.json()['id']

    def test_session_rotation_and_csrf(self):
        anonymous = Client(enforce_csrf_checks=True)
        self.assertEqual(anonymous.get(self.root).status_code,401)
        self.assertEqual(anonymous.get(self.parts+'source.ifc').status_code,401)
        self.assertEqual(anonymous.post('/api/workspaces', {'sample':'Duplex'}).status_code,403)
        wrong = anonymous.get('/api/session').json()['csrf']
        self.assertEqual(self.browser.post(self.root+'scenes',self.doc,content_type='application/json',
                                           HTTP_X_CSRFTOKEN=wrong).status_code,403)
        self.assertEqual(self.browser.post('/api/workspaces',{'sample':'Duplex'}).status_code,409)
        self.assertFalse(Scene.objects.exists())

    def test_share_trial(self):
        path = self.save()
        _, _, second = seed()
        call_command('share_trial', stdout=StringIO())
        a, b = Client(enforce_csrf_checks=True), Client(enforce_csrf_checks=True)
        sessions = [visitor.get('/api/session').json() for visitor in (a,b)]
        self.assertTrue(sessions[0]['publicTrial'])
        self.assertEqual(sessions[0]['projects'], sessions[1]['projects'])
        root = '/api/projects/' + sessions[0]['projects'][0]['project_id'] + '/'
        self.assertEqual({item['version'] for item in b.get(root).json()['models']},
                         {self.model['version'], second['version']})
        self.assertEqual(a.get(root+path).json()['document'], self.doc)
        self.assertEqual(b.get(self.root+path).status_code,404)
        self.assertEqual(b.get(self.root+self.parts+'source.ifc').status_code,404)
        self.assertEqual(b.put(root+path,self.doc,content_type='application/json',HTTP_IF_MATCH='1').status_code,403)
        self.doc['name']='公共修改'
        change=b.put(root+path,self.doc,content_type='application/json',HTTP_IF_MATCH='1',
                     HTTP_X_CSRFTOKEN=sessions[1]['csrf'])
        self.assertEqual(change.status_code,200)
        self.assertEqual(a.get(root+path).json()['document'],self.doc)
        self.assertEqual(a.put(root+path,self.doc,content_type='application/json',HTTP_IF_MATCH='1',
                               HTTP_X_CSRFTOKEN=sessions[0]['csrf']).status_code,409)
        for client in (a,b):
            self.assertNotIn(settings.SESSION_COOKIE_NAME,client.cookies)

    def test_reopen_sample_preserves_existing_scene(self):
        path = self.save()
        before = self.browser.get(self.root + path).json()
        sample = self.root + 'samples/'
        self.assertEqual(self.browser.post(sample + 'Architectural').json()['version'], self.model['version'])
        added = self.browser.post(sample + 'Duplex').json()['version']
        self.assertNotEqual(added, self.model['version'])
        self.assertEqual(self.browser.post(sample + 'Duplex').json()['version'], added)
        self.assertEqual(self.browser.post(sample + 'missing').status_code, 404)
        self.assertEqual(self.browser.get(self.root + path).json(), before)
        self.assertEqual(Version.objects.count(), 2)

    def test_empty_workspace_needs_no_samples(self):
        client = Client(enforce_csrf_checks=True)
        csrf = client.get('/api/session').json()['csrf']
        response = client.post('/api/workspaces', {'sample':'empty'}, HTTP_X_CSRFTOKEN=csrf)
        self.assertEqual(response.status_code,201)
        self.assertIsNone(response.json()["model"])
        root = '/api/projects/'+response.json()['project']+'/'
        self.assertEqual(client.get(root).json(),dict(models=[],graphics=[],images=[],videos=[],tilesets=[],maps=[],scenes=[]))
        self.assertEqual(self.browser.get(root).status_code,404)

    def test_map_permission_and_scene(self):
        from .maps import endpoint
        for value in ('file:///x', 'https://someone@maps.example', 'https://maps.example/?a=b',
                      'http://maps.example/wms', 'https://maps.example/#a'):
            with self.assertRaises(ValueError):
                endpoint(value)
        key = self.root.split('/')[-2]
        source = MapService.objects.create(project_id=key, name='Globe', protocol='WMS',
                                           endpoint='http://127.0.0.1:7451/wms')
        other, outsider, _ = seed()
        path = 'maps/' + str(source.id) + '/'
        self.assertEqual(Client().get(self.root+path).status_code, 401)
        self.assertEqual(other.get(self.root+path).status_code, 404)
        self.assertEqual(other.get(outsider+path).status_code, 404)
        self.assertEqual(other.get(outsider).json()['maps'], [])
        self.assertNotIn('endpoint', self.browser.get(self.root).json()['maps'][0])
        for extra in ('?SERVICE=WMS&REQUEST=GetCapabilities&URL=other',
                      '?SERVICE=WMS&REQUEST=GetCapabilities&REQUEST=GetMap',
                      '?SERVICE=WMTS&REQUEST=GetCapabilities', '0/0/0.png', '?SERVICE=WMS&REQUEST=Write'):
            self.assertEqual(self.browser.get(self.root+path+extra).status_code, 400)
        layer = dict(id=str(uuid4()), service=str(source.id), protocol='WMS', layer='natural', style='',
                     format='image/jpeg', version='1.3.0', crs='EPSG:3857', maxLevel=5,
                     name='World', opacity=1, visible=True)
        self.doc['spatial'] = dict(origin=dict(latitude=0, longitude=0, height=0), layers=[], maps=[layer])
        self.save()
        bundle = self.browser.post(self.root+'scenes/delivery', self.doc, content_type='application/json')
        self.assertEqual(bundle.status_code, 422)
        self.assertIn('地图服务', bundle.json()['error'])
        self.assertNotIn(source.endpoint, bundle.json()['error'])
        def status():
            return self.browser.post(self.root+'scenes', self.doc, content_type='application/json').status_code
        layer['url'] = 'https://maps.example'
        self.assertEqual(status(), 422)
        del layer['url']
        layer['id'] = self.doc['instances'][0]['id']
        self.assertEqual(status(), 422)
        layer.update(id=str(uuid4()), service=str(uuid4()))
        self.assertEqual(status(), 404)

    def test_registered_address_is_a_project_lookup_not_a_fetch(self):
        link = 'https://maps.example/ogc'
        key = self.root.split('/')[-2]
        for protocol in ('WMS', 'WMTS', '3DTILES'):
            MapService.objects.create(project_id=key, protocol=protocol, name=protocol, endpoint=link)
        path = 'maps/lookup'
        url = self.root + path
        other, outsider, _ = seed()
        data = dict(url=link)
        self.assertEqual(Client().post(url, data).status_code, 401)
        self.assertEqual(other.post(url, data).status_code, 404)
        self.assertEqual(other.post(outsider+path, data).status_code, 404)
        self.assertEqual(self.browser.post(url, dict(url=link+'/other')).status_code, 404)
        self.assertEqual(self.browser.post(url, dict(url=link+'?x=1')).status_code, 400)
        matches = self.browser.post(url, data).json()['maps']
        self.assertCountEqual([row['protocol'] for row in matches], ['WMS', 'WMTS'])
        self.assertTrue(all(set(row) == {'id', 'name', 'protocol'} for row in matches))

    def test_vector_scope_and_shape(self):
        from io import BytesIO
        from zipfile import ZipFile
        import shapefile
        from pyproj import CRS
        from .vectors import collection, parts
        key = self.root.split('/')[-2]
        source = MapService.objects.create(project_id=key, name='Park', protocol='SHP',
                                           endpoint='http://127.0.0.1:7455/parks.zip')
        other, outsider, _ = seed()
        path = 'maps/' + str(source.id) + '/'
        self.assertEqual(Client().get(self.root+path).status_code, 401)
        self.assertEqual(other.get(self.root+path).status_code, 404)
        self.assertEqual(other.get(outsider+path).status_code, 404)
        for extra in ('?url=other', 'other.geojson', 'park.shp'):
            self.assertEqual(self.browser.get(self.root+path+extra).status_code, 400)
        style = dict(color='#dce5ff', height=12.5, width=1, size=6, textSize=12, fill=True, lines=True,
                     points=True, extrusion={'field':'h','unit':'ft'}, minZoom=12)
        layer = dict(id=str(uuid4()), service=str(source.id), protocol='SHP', name='Footprints',
                     opacity=1, visible=True, vector=style)
        self.doc['spatial'] = dict(origin=dict(latitude=0, longitude=0, height=0), layers=[], maps=[layer])
        self.save()
        style["palette"] = {"byGeometry": {
            "Polygon": {"field": "height", "steps": [{"from": -1.25, "color": "#0099cc"}]},
            "LineString": {"field": "class", "entries": [{"value": "A", "color": "#cc9900"}]}}}
        self.save()
        for invalid in ({"byGeometry": {"Ring": {}}}, {"field": "class", "steps": [], "entries": []},
                        {"field": "height", "steps": [{"from": "9", "color": "#ffffff"}]}):
            bad = dict(layer, vector=dict(style, palette=invalid))
            doc = dict(self.doc, spatial=dict(self.doc['spatial'], maps=[bad]))
            self.assertEqual(self.browser.post(self.root+'scenes', doc, content_type="application/json").status_code, 422)
        for update, expected in (({'url':'file:///test'},422), ({'protocol':'KML'},404), ({'terrain':str(uuid4())},422)):
            self.doc['spatial']['maps'] = [{**layer, **update}]
            self.assertEqual(self.browser.post(self.root+'scenes', self.doc, content_type='application/json').status_code, expected)
        shp, dbf, raw = BytesIO(), BytesIO(), BytesIO()
        with shapefile.Writer(shp=shp, dbf=dbf, encoding='gbk') as writer:
            writer.field('title','C')
            writer.record('标高')
            writer.pointz(500000, 0, 23.4)
        with ZipFile(raw, 'w') as z:
            z.writestr('A/N.SHP',shp.getvalue())
            z.writestr('A/N.dbf',dbf.getvalue())
            z.writestr('A/N.cpg','936')
            z.writestr('A/N.prj',CRS.from_epsg(32618).to_wkt('WKT1_ESRI'))
        with self.assertRaises(ValueError):
            parts(raw.getvalue(), 10)
        files = parts(raw.getvalue(), 5000)
        item, = collection(files)['features']
        self.assertEqual(item['properties']['title'], '标高')
        self.assertNotIn('id',item)
        lon, lat, h = item['geometry']['coordinates']
        self.assertAlmostEqual(lon,-75)
        self.assertEqual([lat,h],[0,23.4])
        with self.assertRaises(ValueError):
            collection({**files, 'cpg':b'utf8'})
        with self.assertRaises(ValueError):
            collection({**files, 'prj':b''})
        pair, table = BytesIO(), BytesIO()
        with shapefile.Writer(shp=pair, dbf=table) as writer:
            writer.field('tag','C')
            writer.record('first')
            writer.pointz(500000, 0, 15)
            writer.record('second')
            writer.pointz(500000, 0, 20)
        with self.assertRaises(ValueError):
            collection({**files, 'shp':pair.getvalue()})
        with self.assertRaises(ValueError):
            collection({**files, 'dbf':table.getvalue()})
        deleted = bytearray(table.getvalue())
        deleted[int.from_bytes(deleted[8:10], 'little')] = ord('*')
        row, = collection({**files, 'shp':pair.getvalue(), 'dbf':bytes(deleted)})['features']
        self.assertEqual(row['properties']['tag'], 'second')
        self.assertEqual(row['geometry']['coordinates'][2], 20)

    def test_terrain_scope_and_path(self):
        key = self.root.split('/')[-2]
        source = MapService.objects.create(project_id=key, name='Alps', protocol='TERRAIN',
                                           endpoint='http://127.0.0.1:7452/alps')
        path = 'maps/' + str(source.id) + '/'
        other, outsider, _ = seed()
        for part in ('layer.json', '8/265/193.terrain', '0/1/0.terrain?extensions=metadata&v=1.4.0'):
            self.assertEqual(Client().get(self.root+path+part).status_code, 401)
            self.assertEqual(other.get(self.root+path+part).status_code, 404)
            self.assertEqual(other.get(outsider+path+part).status_code, 404)
        for part in ('', 'layer.json?url=other', 'layer.json?v=1', '8/265/193.png', '8/265/193.terrain?a=b',
                     '8/265/193.terrain?extensions=other', '8/265/193.terrain?extensions=metadata&extensions=metadata',
                     '8/265/193.terrain?extensions=metadata&url=other', 'layer.json?extensions=metadata',
                     '8/265/193.terrain?v=1&v=2', '8/265/193.terrain?v=1%26x', 'other/layer.json'):
            self.assertEqual(self.browser.get(self.root+path+part).status_code, 400)
        layer = dict(id=str(uuid4()), service=str(source.id), protocol='TERRAIN',
                     name='Alps', opacity=1, visible=True)
        self.doc['spatial'] = dict(origin=dict(latitude=46, longitude=7, height=0), layers=[], maps=[layer])
        self.save()
        field = dict(layer=layer['id'], points=[[0, 10, 0], [3, 11, 0], [4, 12, 2]], name='A')
        cut = dict(field, id=str(uuid4()), kind='excavate', base=12, depth=3)
        shade = dict(field, id=str(uuid4()), kind='terrainOpacity', opacity=.5)
        self.doc['shapes'] = [cut, shade]
        self.save()
        image = MapService.objects.create(project_id=key, name='Imagery', protocol='TMS',
                                          endpoint='http://127.0.0.1:7454/tms')
        overlay = dict(id=str(uuid4()), service=str(image.id), protocol='TMS', terrain=layer['id'],
                       name='Valley', opacity=.8, visible=True)
        self.doc['spatial']['maps'].append(overlay)
        self.save()
        for item, ident in ((overlay, layer['service']), (overlay, overlay['id']), (layer, layer['id'])):
            original = dict(item)
            item['terrain'] = ident
            self.assertEqual(self.browser.post(self.root+'scenes', self.doc, content_type='application/json').status_code, 422)
            item.clear()
            item.update(original)
        for bad in (dict(cut, layer=str(source.id)), dict(cut, layer=self.doc['instances'][0]['id']),
                    dict(shade, depth=3), dict(shade, points=field['points'][:2])):
            res = self.browser.post(self.root+'scenes', dict(self.doc, shapes=[bad]), content_type='application/json')
            self.assertEqual(res.status_code, 422)
        layer['protocol'] = 'TMS'
        self.assertEqual(self.browser.post(self.root+'scenes', self.doc, content_type='application/json').status_code, 404)

    def test_read_only_and_membership_revocation(self):
        path = self.root+self.save()
        Membership.objects.update(edit=False)
        self.assertEqual(self.browser.get(path).status_code,200)
        self.assertEqual(self.browser.put(path,self.doc,content_type='application/json',HTTP_IF_MATCH='1').status_code,403)
        self.assertEqual(self.browser.post(self.root+'versions',{'file':upload()}).status_code,403)
        Membership.objects.all().delete()
        self.assertEqual(self.browser.get(self.parts+'objects.json').status_code,404)
        self.assertEqual(self.browser.get(path).status_code,404)

    def test_static_delivery_is_scoped_and_does_not_save(self):
        route = 'scenes/delivery'
        other, root, foreign = seed()

        def post(client, url, doc):
            return client.post(url + route, doc, content_type='application/json')

        self.assertEqual(post(Client(), self.root, self.doc).status_code, 401)
        self.assertEqual(post(other, self.root, self.doc).status_code, 404)
        self.assertEqual(post(other, root, self.doc).status_code, 404)
        self.assertEqual(post(self.browser, self.root, {**self.doc, 'token': 'not-allowed'}).status_code, 422)
        self.doc['instances'].append({**self.doc['instances'][0], 'id': str(uuid4())})
        response = post(self.browser, self.root, self.doc)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Content-Type'], 'application/zip')
        self.assertIn('no-store', response['Cache-Control'])
        with ZipFile(BytesIO(streamed(response))) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual(json.loads(archive.read('scene.json')), self.doc)
            versions = json.loads(archive.read('bundle.json'))['versions']
            self.assertEqual(versions, {self.model['version']: 'ifc'})
            self.assertNotIn(foreign['version'], versions)
            for name in ('sdk/player.js', 'sdk/sdk.js', 'sdk/license.md', 'index.html'):
                self.assertTrue(archive.read(name))
            prefix = 'versions/' + self.model['version'] + '/'
            self.assertCountEqual([k for k in archive.namelist() if k.startswith('versions/')],
                                  [prefix+'geometry.glb', prefix+'objects.json'])
            self.assertEqual(archive.read(prefix+'geometry.glb'), streamed(self.browser.get(self.parts+'geometry.glb')))
        self.assertFalse(Scene.objects.exists())
        Membership.objects.update(edit=False)
        self.assertEqual(post(self.browser, self.root, self.doc).status_code, 403)

    def test_foreign_project_and_version_references(self):
        other, root, _ = seed()
        self.assertEqual(Project.objects.values('tenant').distinct().count(),2)
        path = self.save()
        version = 'versions/'+self.model['version']+'/'
        for url in [self.root, self.root+path, root+path,
                    *(project+version+part for project in (self.root,root)
                      for part in ('source.ifc','geometry.glb','objects.json','asset.glb'))]:
            self.assertEqual(other.get(url).status_code,404)
        self.assertEqual(other.put(root+path,self.doc,content_type='application/json',HTTP_IF_MATCH='1').status_code,404)
        self.assertEqual(other.post(root+'scenes',self.doc,content_type='application/json').status_code,404)
        self.assertEqual(other.post(root+'versions',{'asset':self.model['asset'],'file':upload()}).status_code,404)
        self.assertEqual(Scene.objects.count(),1)
        self.assertEqual(Version.objects.count(),2)

    def test_immutable_index_transfer(self):
        url = self.parts+"objects.json"
        plain = self.browser.get(url)
        self.assertNotIn("Content-Encoding", plain.headers)
        expected = streamed(plain)
        reply = self.browser.get(url, HTTP_ACCEPT_ENCODING="gzip, deflate, br")
        self.assertIn("no-store", reply.headers["Cache-Control"])
        self.assertIn("Accept-Encoding", reply.headers["Vary"])
        self.assertEqual(reply.headers["Content-Encoding"], "gzip")
        self.assertEqual(decompress(streamed(reply)), expected)
        response = self.browser.get(self.parts+"geometry.glb", HTTP_ACCEPT_ENCODING="gzip")
        self.assertNotIn("Content-Encoding", response.headers)
        response.close()

    def test_version_source_and_provenance(self):
        get = self.browser.get
        original = get(self.parts+'source.ifc')
        self.assertEqual(sha256(streamed(original)).hexdigest(), SAMPLES['Architectural'])
        self.assertIn('no-store', original.headers['Cache-Control'])
        self.assertEqual(json.loads(streamed(get(self.parts+'objects.json')))['sourceSHA256'],SAMPLES['Architectural'])
        self.assertTrue(streamed(get(self.parts+'geometry.glb')).startswith(b'glTF'))
        self.assertEqual(get(self.parts+'other').status_code,404)
        scene = self.root+self.save()
        r = self.browser.post(self.root+'versions',{'asset':self.model['asset'],'file':upload()})
        self.assertEqual(r.status_code,201)
        self.assertEqual(r.json()['asset'],self.model['asset'])
        self.assertNotEqual(r.json()['version'],self.model['version'])
        self.assertEqual(self.browser.get(scene).json()['document'],self.doc)

    def test_ifc_published_materials(self):
        version = self.browser.post(self.root+"versions", {"file": upload()}).json()["version"]
        url = self.root+"versions/"+version+"/"
        objects = json.loads(streamed(self.browser.get(url+"objects.json")))["objects"]
        blob = streamed(self.browser.get(url+"geometry.glb"))
        gltf = json.loads(blob[20:20+struct.unpack_from("<I", blob, 12)[0]])
        links = {o["globalId"]: set(o["renderMaterials"]) for o in objects if o["geometry"]}
        ids = [m["extras"]["nbim2MaterialId"] for m in gltf["materials"]]
        self.assertEqual(len(ids), len(set(ids)))
        for node in gltf["nodes"]:
            if "mesh" in node:
                parts = gltf["meshes"][node["mesh"]]["primitives"]
                self.assertEqual({ids[p["material"]] for p in parts}, links[node["extras"]["ifcGlobalId"]])
        slab = "0ZTBBPo6f6bxqV2K7Oelrq"
        other = "12UVOn4wvAJPMUExKdZLb8"
        floor = "3zR0BOEcLADRKln4HYporH"
        self.assertEqual(links[slab], links[other])
        key = next(iter(links[slab]))
        item = dict(id=str(uuid4()), version=version, position=[0]*3, rotation=[0, 0, 0, 1], scale=[1]*3,
                    materials={key: {"color": "#336699"}}, componentMaterials={slab: {key: {"roughness": 0}}})
        self.doc = dict(format="nbim2.scene/1", name="饰面", instances=[item], rules=[])
        self.save()
        for bad in ({"componentMaterials": {floor: {key: {"opacity": 0.3}}}},
                    {"materials": {str(uuid4()): {"metalness": 0.2}}},
                    {"materials": {key: {"textures": {"baseColor": "invalid"}}}},
                    {"materials": {key: {"tileSize": 0}}},
                    {"version": self.model["version"]}):
            data = {**self.doc, "instances": [{**item, **bad}]}
            response = self.browser.post(self.root+"scenes", data, content_type="application/json")
            self.assertEqual(response.status_code, 422)
        self.assertEqual(Scene.objects.count(), 1)

        hdr = b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 4 +X 8\n" + (b"\x02\x02\x00\x08"+b"\x88\x80"*4)*4
        def image(client, root):
            return client.post(root+"versions", {"file":SimpleUploadedFile("map.hdr",hdr)}).json()["version"]
        foreign, other_root, _ = seed()
        picture = image(self.browser, self.root)
        outside = image(foreign, other_root)
        item["materials"][key].update(textures={"baseColor":picture},tileSize=1.75)
        direct = item["componentMaterials"][slab][key]
        direct.update(textures={"roughness":picture,"baseColor":None})
        saved = self.save()
        self.assertEqual(self.browser.get(self.root+saved).json()["document"], self.doc)
        for edit, slot in ((item["materials"][key],"baseColor"),(direct,"roughness")):
            for value in (version, outside, str(uuid4())):
                edit["textures"][slot] = value
                self.assertEqual(self.browser.post(self.root+"scenes",self.doc,content_type="application/json").status_code,404)
            edit["textures"][slot] = picture

    def test_open_asset_has_no_session_and_preserves_geometry(self):
        def split(data):
            n = struct.unpack_from('<I',data,12)[0]
            return json.loads(data[20:20+n]), data[20+n:]
        original, binary = split(streamed(self.browser.get(self.parts+'geometry.glb')))
        glb = self.browser.get(self.parts+'asset.glb')
        self.assertEqual(glb.status_code,200)
        self.assertIn('no-store',glb.headers['Cache-Control'])
        packed, payload = split(streamed(glb))
        self.assertEqual(binary,payload)
        record = packed['extras'].pop('nbim2')
        self.assertEqual(record,{'format':'nbim2.asset/1','model':self.model,
                                 'index':json.loads(streamed(self.browser.get(self.parts+'objects.json')))})
        if not packed['extras']:
            del packed['extras']
        self.assertEqual(original,packed)

    def test_geographic_references_stay_distinct(self):
        import ifcopenshell
        from processor.ifc import references
        src = settings.LAB / 'samples'
        model = ifcopenshell.open(str(src / 'DigitalHub2.ifc'))
        projected, site = references(model, 1)
        self.assertEqual((projected['crs'], projected['longitude'], projected['latitude']), ('EPSG:3857', 0, 0))
        self.assertEqual(site['method'], 'IfcSite')
        self.assertAlmostEqual(site['latitude'], 48.137599945)
        self.assertAlmostEqual(site['longitude'], 11.5799398422)
        self.assertAlmostEqual(site['source'][0], .000045294933)
        self.assertEqual(site['elevation'], 519)
        self.assertNotIn('height', site)
        model.by_type('IfcProjectedCRS')[0].Name = 'Unknown'
        failed, unchanged = references(model, 1)
        self.assertIn('issue', failed)
        self.assertNotIn('latitude', failed)
        self.assertEqual(site, unchanged)
        del model
        model = ifcopenshell.open(str(src / 'Architectural.ifc'))
        record, = references(model, .001)
        self.assertEqual(record['crs'], 'EPSG:32760')
        self.assertAlmostEqual(record['longitude'], 179.08014671751)
        self.assertAlmostEqual(record['latitude'], -8.46219994181)
        self.assertAlmostEqual(record['yaw'], 60.30624, places=4)
        self.assertAlmostEqual(record['elevation'], 1.3)

    def test_failed_conversion_does_not_publish(self):
        r = self.browser.post(self.root+'versions',{'file':SimpleUploadedFile('bad.ifc', b'not an IFC')})
        self.assertEqual(r.status_code,422)
        self.assertEqual(self.browser.post(self.root+'versions',{'asset':'bad','file':upload()}).status_code,404)
        self.assertEqual(Version.objects.count(),1)

    def queue(self, file=None):
        r = self.browser.post(self.root+'versions', {'file': file or upload(), 'asset': self.model['asset']},
                              HTTP_PREFER='wait=10, respond-async')
        self.assertEqual(r.status_code, 202)
        self.assertEqual(r.json()['state'], 'queued')
        return r['Location']

    def test_queue_publishes_only_after_worker_success(self):
        path = self.queue()
        other, other_root, _ = seed()
        self.assertEqual(other.get(path).status_code, 404)
        self.assertEqual(other.post(path.replace(self.root, other_root)+'/cancel').status_code, 404)
        self.assertEqual(other.get(other_root+'imports').json()['imports'], [])
        self.assertEqual(len(self.browser.get(self.root).json()['models']), 1)
        call_command('db_worker', batch=True, verbosity=0)
        data = self.browser.get(path).json()
        self.assertEqual(data['state'], 'published')
        self.assertEqual(data['model']['asset'], self.model['asset'])
        self.assertNotEqual(data['model']['version'], self.model['version'])
        self.assertEqual(self.browser.post(path+'/cancel').status_code, 409)
        self.assertEqual(len(self.browser.get(self.root).json()['models']), 2)

    def test_cancelled_and_failed_jobs_do_not_publish(self):
        path = self.queue()
        self.assertEqual(self.browser.post(path+'/cancel').json()['state'], 'cancelled')
        bad = self.queue(SimpleUploadedFile('bad.ifc', b'not IFC'))
        call_command('db_worker', batch=True, verbosity=0)
        self.assertEqual(self.browser.get(path).json()['state'], 'cancelled')
        data = self.browser.get(bad).json()
        self.assertEqual((data['state'], data['status']), ('failed', 422))
        self.assertNotIn('traceback', data)
        self.assertEqual(self.browser.post(bad+'/cancel').status_code, 409)
        self.assertEqual(self.browser.get(bad).json(), data)
        self.assertEqual(Version.objects.count(), 1)

    def test_queued_permission_rechecked(self):
        path = self.queue()
        Membership.objects.update(edit=False)
        call_command('db_worker', batch=True, verbosity=0)
        self.assertEqual(self.browser.get(path).json()['status'], 403)
        self.assertEqual(self.browser.post(path+'/cancel').status_code, 403)
        self.assertEqual(Version.objects.count(), 1)

    def test_worker_interrupted_after_claim_has_a_deadline(self):
        path = self.queue()
        task = DBTaskResult.objects.get()
        task.claim("interrupted")
        self.assertEqual(self.browser.get(path).json()['state'], 'running')
        DBTaskResult.objects.update(started_at=timezone.now()-timedelta(seconds=ingest.WORKER_TIMEOUT+1))
        data = self.browser.get(path).json()
        self.assertEqual((data['state'], data['status']), ('failed', 504))
        with self.assertRaises(ingest.Expired):
            ingest.convert.call(data['id'])
        self.assertEqual(Version.objects.count(), 1)

    def test_subscene_validation_is_scoped_and_does_not_publish(self):
        a, b = str(uuid4()), str(uuid4())
        parent = dict(id=a, name='同一组')
        child = dict(id=b, name='子场景', parent=a)
        item = self.doc['instances'][0]
        item.pop('yaw')
        item.update(rotation=[0,0,0,1], scale=[1,1,1], subscene=b)
        self.doc.update(format='nbim2.scene/1', subscenes=[parent,child])

        def validate(doc, client=self.browser, root=self.root):
            return client.post(root+'scenes/validate', doc, content_type='application/json').status_code

        self.assertEqual(validate(self.doc), 204)
        self.assertEqual(self.browser.get(self.root).json()['scenes'], [])
        other, root, _ = seed()
        self.assertEqual(validate(self.doc,other,root), 404)
        for folders in ([], [child], [parent], [parent,child,child], [dict(parent,parent=b),child]):
            self.assertEqual(validate(dict(self.doc,subscenes=folders)), 422)
        self.assertEqual(validate(dict(self.doc,script='run()')), 422)
        self.save()

    def test_scene_assemblies_do_not_change_import_ownership(self):
        root, group, source = (str(uuid4()) for _ in range(3))
        item = self.doc['instances'][0]
        item.pop('yaw')
        item.update(rotation=[0,0,0,1], scale=[1,1,1], subscene=source, assembly=group)
        outer = dict(id=root, name='外层')
        inner = dict(id=group, name='展台', assembly=root)
        self.doc.update(format='nbim2.scene/1', subscenes=[dict(id=source, name='导入 A')],
                        assemblies=[outer, inner])
        for groups in ([], [outer], [inner], [outer, inner, inner], [dict(outer, assembly=group), inner],
                       [outer, inner, dict(id=item['id'], name='同名')], [outer, dict(inner, subscene=root)]):
            response = self.browser.post(self.root+'scenes/validate', dict(self.doc, assemblies=groups),
                                         content_type='application/json')
            self.assertEqual(response.status_code, 422)
        self.save()

    def test_sheet_marks_keep_project_image_and_exact_placement(self):
        from PIL import Image
        data = BytesIO()
        Image.new('RGB', (32, 24)).save(data, format='PNG')
        image = self.browser.post(self.root+'versions', dict(file=SimpleUploadedFile('plan.png', data.getvalue()))).json()
        parts = json.loads(streamed(self.browser.get(self.parts+'objects.json')))['objects']
        i = self.doc['instances'][0]
        target = dict(instance=i['id'], version=i['version'], globalId=next(o['globalId'] for o in parts if o['geometry']))
        mark = dict(target=target, rect=[0, .25, .5, 1], color='#ff6980')
        sheet = dict(id=str(uuid4()), image=image['version'], name='立面', marks=[mark])
        self.doc.update(sheets=[sheet])
        self.save()

        def write(*sheets):
            return self.browser.post(self.root+'scenes', dict(self.doc, sheets=sheets), content_type='application/json').status_code
        self.assertEqual(write(sheet, sheet), 422)
        self.assertEqual(write(dict(sheet, image=i['version'])), 404)
        self.assertEqual(write(dict(sheet, subscene=str(uuid4()))), 422)
        for change in [dict(rect=[0, 0, 0, 1]), dict(rect=[1, 0, .5, 1]), dict(rect=[0, 0, 2, 1]),
                       dict(target=dict(target, instance=str(uuid4()))), dict(target=dict(target, globalId='unknown')),
                       dict(target=dict(target, version=image['version'])), dict(color='red')]:
            self.assertEqual(write(dict(sheet, marks=[dict(mark, **change)])), 422)

    def test_labels_keep_placement_identity_not_live_values(self):
        objects = json.loads(streamed(self.browser.get(self.parts+'objects.json')))['objects']
        gid = next(o['globalId'] for o in objects if o['geometry'])
        i = self.doc['instances'][0]
        target = dict(instance=i['id'], version=i['version'], globalId=gid)
        free = dict(id=str(uuid4()), name='入口', position=[4,2,-1.2], offset=[0,-12],
                    leader=dict(color='#ddffff', width=1.5), source=dict(kind='text', text='北门'),
                    color='#ffffff', background='#283746', fontSize=14, icon='pin', action='focus')
        tag = dict(free, id=str(uuid4()), name='构件数据', target=target, action='select', near=0,
                   group='构件', source=dict(kind='input',channel='test'))
        self.doc.update(labels=[free,tag])
        self.save()
        for change in [dict(id=free['id']),dict(id=i['id']),dict(target=dict(target,globalId='unknown')),
                       dict(target=dict(target,version=str(uuid4()))),dict(target=dict(target,instance=str(uuid4()))),
                       dict(target=dict(target,node=str(uuid4()))),dict(source=dict(tag['source'],value=1)),
                       dict(near=-1),dict(subscene=str(uuid4())),dict(offset=[0]),dict(onclick='run()')]:
            doc = dict(self.doc, labels=[free,dict(tag,**change)])
            self.assertEqual(self.browser.post(self.root+'scenes',doc,content_type='application/json').status_code,422)
        for change in [dict(action='select'),dict(source=tag['source'])]:
            doc = dict(self.doc,labels=[dict(free,**change)])
            self.assertEqual(self.browser.post(self.root+'scenes',doc,content_type='application/json').status_code,422)
        card = dict(html='<div class="note">{{name}} <b>{{value}}</b></div>', css='.note{display:flex}', width=230, height=58)
        self.doc['labels'][1]['card'] = card
        self.save()
        for change, status in [(dict(html='<script>0</script>'),422),(dict(html='<p onclick="noop()">x</p>'),422),
                               (dict(html='<img src="{{image}}">'),422),(dict(css='@import "remote";'),422),
                               (dict(html='<img src="https://example.invalid/a.jpg">'),422),
                               (dict(image=i['version']),404),(dict(height=0),422)]:
            doc = dict(self.doc,labels=[dict(tag,card=dict(card,**change))])
            self.assertEqual(self.browser.post(self.root+'scenes',doc,content_type='application/json').status_code,status)

    def test_motion_keyframes_use_real_placements_and_do_not_store_playback(self):
        objects = json.loads(streamed(self.browser.get(self.parts+'objects.json')))['objects']
        gid = next(o['globalId'] for o in objects if o['geometry'])
        item = self.doc['instances'][0]
        item.pop('yaw')
        item.update(rotation=[0,0,0,1], scale=[1,1,1])
        target = dict(instance=item['id'], version=item['version'], globalId=gid)
        pose = dict(position=[0,0,0], rotation=[0,0,0,1], scale=[1,1,1])
        first = dict(at=0, pose=pose, ease='smooth')
        key = dict(at=2.125, pose=dict(pose, position=[0,5,0]))
        clip = dict(kind='object', id=str(uuid4()), name='吊装', target=target,
                    loop='pingpong', keys=[first, key])
        camera = dict(kind='camera', id=str(uuid4()), name='查看', loop='once',
                      keys=[dict(at=0, ease='hold', view=dict(eye=[1,1,1], target=[0,0,0]))])
        route = dict(id=str(uuid4()), kind='path', name='连廊', loop='repeat', points=[[0,1,0],[4,1,0],[4,2,7]],
                     speed=2.25, height=1.7, showLine=True, distance=0, pitch=0)
        whole = dict(clip, id=str(uuid4()), target=dict(instance=item['id'], version=item['version']),
                     keys=[dict(first, visible=False), dict(key, visible=True)])
        self.doc.update(format='nbim2.scene/1', motions=[camera,clip,route,whole])
        self.save()
        for bad in [dict(clip, id=camera['id']), dict(clip, keys=[]), dict(clip, keys=[key, first]),
                    dict(clip, keys=[first,first]), dict(clip, keys=[dict(first, at=-1)]),
                    dict(clip, keys=[dict(first, ease='bad')]),
                    dict(clip, keys=[dict(first, visible=False)]),
                    dict(whole, keys=[dict(first, visible="false")]),
                    dict(clip, keys=[dict(first, pose=dict(pose, rotation=[0,0,0,0]))]),
                    dict(clip, target=dict(target,version=str(uuid4()))),
                    dict(clip, target=dict(target,instance=str(uuid4()))),
                    dict(clip, target=dict(target,globalId='unknown')),
                    dict(clip, target=dict(target,node=str(uuid4()))),
                    dict(clip, playing=True), dict(clip, subscene=str(uuid4())), dict(clip, script='run()'),
                    dict(camera, id=str(uuid4()), target=target),
                    dict(route, points=[]), dict(route, points=[[1,0,1],[1,0,1]]), dict(route, height='2'),
                    dict(route, speed=0), dict(route, distance=-1), dict(route, keys=[first]), dict(route, script='run()')]:
            invalid = dict(self.doc, motions=[camera, bad])
            self.assertEqual(self.browser.post(self.root+'scenes',invalid,content_type='application/json').status_code,422)
        self.assertEqual(Scene.objects.count(),1)

    def test_private_recovery_does_not_publish_or_cross_memberships(self):
        other, other_root, data = seed()
        owner = Membership.objects.get(project_id=Version.objects.get(pk=self.model["version"]).asset.project_id)
        person = Membership.objects.get(project_id=Version.objects.get(pk=data["version"]).asset.project_id).user
        Membership.objects.create(project=owner.project, user=person, edit=True)
        key = str(uuid4())
        url = self.root + "recovery/" + key
        item = {"label": "编辑构件", "document": self.doc}

        def send(entry):
            return self.browser.put(url, entry, content_type="application/json")

        self.assertEqual(send(item).status_code, 201)
        self.assertEqual(send(item).status_code, 200)
        self.assertEqual(send(dict(item, label="改写")).status_code, 409)
        self.assertEqual(self.browser.get(url).json()["document"], self.doc)
        self.assertEqual(self.browser.get(self.root).json()["scenes"], [])
        self.assertEqual(other.get(self.root+"recovery").json()["items"], [])
        self.assertEqual(other.get(url).status_code, 404)
        self.assertEqual(other.delete(url).status_code, 404)
        self.assertEqual(other.put(other_root+"recovery/"+key, item, content_type="application/json").status_code, 404)
        self.assertEqual(send(dict(item, document=dict(self.doc, token="x"))).status_code, 422)
        self.assertEqual(send(dict(item, owner=person.id)).status_code, 422)
        self.assertEqual(Client().get(url).status_code, 401)
        owner.edit = False
        owner.save()
        self.assertEqual(send(item).status_code, 403)
        self.assertEqual(self.browser.delete(url).status_code, 403)
        owner.edit = True
        owner.save()
        self.assertEqual(self.browser.delete(url).status_code, 204)
        self.assertEqual(self.browser.get(url).status_code, 404)
        owner.delete()
        self.assertEqual(self.browser.get(self.root+"recovery").status_code, 404)

    def test_model_phase_and_archive_keep_pinned_versions(self):
        path = self.save()
        other, other_root, _ = seed()
        catalog = self.root + '?index=catalog'
        initial = self.browser.get(catalog).json()
        default, = initial["phases"]
        first, = initial["models"]
        self.assertTrue(default["is_default"])
        self.assertEqual(first["phase"], default["id"])
        phases = self.root+'phases'
        foreign = other.get(other_root+'?index=catalog').json()["phases"][0]["id"]
        model = self.root+'models/'+first["asset"]
        def write(method, url, revision=1, **data):
            return method(url, data, content_type="application/json", HTTP_IF_MATCH=str(revision))

        self.assertEqual(write(self.browser.post, phases, parent_id=foreign, name="一").status_code, 404)
        r = write(self.browser.post, phases, parent_id=default["id"], name="机电")
        self.assertEqual(r.status_code, 201)
        phase = r.json()["id"]
        self.assertEqual(write(self.browser.post, phases, name="机电").status_code, 409)
        self.assertEqual(write(self.browser.delete, phases+'/'+default["id"]).status_code, 409)
        self.assertEqual(write(other.put, model, name="图").status_code, 404)
        self.assertEqual(write(self.browser.put, model, name="图", phase=foreign).status_code, 404)
        self.assertEqual(self.browser.post(self.root+'versions', {"file":upload(), "phase":foreign}).status_code, 404)
        self.assertEqual(write(self.browser.put, model, name="图", phase=phase).status_code, 204)
        self.assertEqual(write(self.browser.put, model, name="旧").status_code, 409)
        self.assertEqual(write(self.browser.delete, phases+'/'+phase).status_code, 409)
        new_file = upload()
        new_file.name = "修改版.ifc"
        v = self.browser.post(self.root+'versions', {'file':new_file, 'asset':first["asset"]})
        self.assertEqual(v.status_code, 201)
        self.assertEqual(v.json()["sourceName"], new_file.name)
        self.assertNotEqual(v.json()["version"], first["version"])
        self.assertEqual(write(self.browser.delete, model, 2).status_code, 204)
        versions = self.browser.get(catalog).json()["models"]
        self.assertEqual([v["sourceName"] for v in versions], ["Architectural.ifc", new_file.name])
        self.assertEqual([(v["name"], v["phase"], v["revision"], v["archived"]) for v in versions],
                         [("图", phase, 3, True)] * 2)
        self.assertEqual(self.browser.get(self.root+path).json()["document"], self.doc)
        source = streamed(self.browser.get(self.parts+'source.ifc'))
        self.assertEqual(source, (settings.LAB / "samples/Architectural.ifc").read_bytes())
        self.assertEqual(write(self.browser.post, model+'/restore', 3).status_code, 204)
        self.assertTrue(all(not v.get("archived") for v in self.browser.get(catalog).json()["models"]))
        owner = Membership.objects.get(project_id=self.root.split('/')[-2])
        owner.edit = False
        owner.save()
        self.assertEqual(write(self.browser.delete, model, 4).status_code, 403)
        self.assertEqual(write(self.browser.post, phases, name="施工").status_code, 403)
        self.assertEqual(self.browser.get(catalog).status_code, 200)

    def test_save_receipt_requires_actor_project_revision_and_contents(self):
        url = self.root + "scenes"
        post = dict(content_type="application/json", HTTP_X_SCENE_WRITE=str(uuid4()))
        self.assertEqual(self.browser.post(url, self.doc, **dict(post, HTTP_X_SCENE_WRITE="bad")).status_code, 400)
        created = self.browser.post(url, self.doc, **post)
        item = url + "/" + created.json()["id"]
        self.assertEqual(created.status_code, 201)
        self.assertEqual(set(created.json()), {"id", "revision", "document"})
        self.assertEqual(self.browser.post(url, self.doc, **post).json(), created.json())
        changed = dict(self.doc, name="继续创作")
        self.assertEqual(self.browser.post(url, changed, **post).status_code, 409)
        self.assertEqual(Scene.objects.count(), 1)
        put = dict(post, HTTP_X_SCENE_WRITE=str(uuid4()), HTTP_IF_MATCH="1")
        saved = self.browser.put(item, changed, **put)
        self.assertEqual(saved.json()["revision"], 2)
        self.assertEqual(self.browser.put(item, changed, **put).json(), saved.json())
        self.assertEqual(self.browser.put(item, self.doc, **put).status_code, 409)
        self.assertEqual(self.browser.put(item, changed, **dict(put, HTTP_X_SCENE_WRITE=str(uuid4()))).status_code, 409)
        self.assertEqual(self.browser.post(url, self.doc, **post).status_code, 409)
        other, _, model = seed()
        member = Membership.objects.get(project_id=Version.objects.get(pk=model["version"]).asset.project_id)
        self.assertEqual(other.put(item, changed, **put).status_code, 404)
        project = Scene.objects.get(pk=saved.json()["id"]).project
        access = Membership.objects.create(project=project, user=member.user, edit=True)
        self.assertEqual(other.put(item, changed, **put).status_code, 409)
        separate = other.post(url, self.doc, **post)
        self.assertEqual(separate.status_code, 201)
        self.assertNotEqual(separate.json()["id"], created.json()["id"])
        access.edit = False
        access.save()
        self.assertEqual(other.post(url, self.doc, **post).status_code, 403)
        self.assertEqual(self.browser.get(item).json(), saved.json())
        self.assertEqual(self.browser.delete(item, HTTP_IF_MATCH="2").status_code, 200)
        self.assertEqual(self.browser.put(item, changed, **put).status_code, 409)
        self.assertEqual(self.browser.post(url, self.doc, **post).status_code, 409)

    def test_scene_catalog_and_reversible_removal(self):
        import base64
        from PIL import Image
        image = BytesIO()
        Image.new("RGB", (32, 16), "blue").save(image, "JPEG")
        self.doc["cover"] = "data:image/jpeg;base64," + base64.b64encode(image.getvalue()).decode()
        path = self.save()
        url = self.root + path
        other, _, model = seed()
        member = Membership.objects.get(project_id=Version.objects.get(pk=model["version"]).asset.project_id)
        catalog = self.root + "?index=catalog"
        self.assertNotIn("scenes", self.browser.get(self.root+"?index=assets").json())
        row, = self.browser.get(catalog).json()["scenes"]
        self.assertEqual(row["name"], self.doc["name"])
        self.assertTrue(row["cover"])
        self.assertNotIn("document", row)
        self.assertIsNone(row["removed"])
        self.assertEqual(self.browser.get(url+"/cover").content, image.getvalue())
        self.assertEqual(Client().get(url+"/cover").status_code, 401)
        self.assertEqual(other.get(catalog).status_code, 404)
        self.assertEqual(other.delete(url, HTTP_IF_MATCH="1").status_code, 404)
        self.assertEqual(other.get(url+"/cover").status_code, 404)
        self.assertEqual(self.browser.post(self.root+"scenes", dict(self.doc, cover="data:image/jpeg;base64,eA=="),
                                           content_type="application/json").status_code, 422)
        project = Version.objects.get(pk=self.model["version"]).asset.project
        Membership.objects.create(project=project, user=member.user)
        self.assertEqual(other.get(url+"/cover").content, image.getvalue())
        self.assertEqual(other.delete(url, HTTP_IF_MATCH="1").status_code, 403)
        self.assertEqual(self.browser.delete(url, HTTP_IF_MATCH="2").status_code, 409)
        removed = self.browser.delete(url, HTTP_IF_MATCH="1").json()
        self.assertIsNotNone(removed["removed"])
        self.assertEqual(removed["revision"], 2)
        self.assertEqual(self.browser.get(url).status_code, 404)
        self.assertEqual(self.browser.get(url+"/cover").status_code, 404)
        self.assertEqual(self.browser.get(self.root).json()["scenes"], [])
        self.assertEqual(self.browser.get(catalog).json()["scenes"], [removed])
        self.assertEqual(other.get(catalog).json()["scenes"], [])
        self.assertEqual(other.post(url+"/restore", HTTP_IF_MATCH="2").status_code, 403)
        self.assertEqual(self.browser.put(url, self.doc, content_type="application/json", HTTP_IF_MATCH="2").status_code, 409)
        self.assertEqual(self.browser.post(url+"/restore", HTTP_IF_MATCH="1").status_code, 409)
        restored = self.browser.post(url+"/restore", HTTP_IF_MATCH="2").json()
        self.assertEqual(restored["revision"], 3)
        self.assertIsNone(restored["removed"])
        self.assertEqual(self.browser.delete(url, HTTP_IF_MATCH="1").status_code, 409)
        self.assertEqual(other.get(url).json()["document"], self.doc)
        self.assertEqual(other.get(self.root).json()["scenes"][0]["document"], self.doc)

    def test_optimistic_update(self):
        url = self.root+self.save()
        r = self.browser.put(url,{**self.doc,'name':'新修订'},content_type='application/json',HTTP_IF_MATCH='1')
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json()['revision'],2)
        old = self.browser.put(url,self.doc,content_type='application/json',HTTP_IF_MATCH='1')
        self.assertEqual(old.status_code,409)
        self.assertEqual(self.browser.get(url).json()['document']['name'],'新修订')

    def test_triggers_validate_references_and_allow_only_scene_actions(self):
        objects = json.loads(streamed(self.browser.get(self.parts+'objects.json')))['objects']
        gid = next(o['globalId'] for o in objects if o['geometry'])
        item = self.doc['instances'][0]
        item.pop('yaw')
        item.update(rotation=[0,0,0,1], scale=[1,1,1])
        ref = dict(instance=item['id'], version=item['version'], globalId=gid)
        area = dict(kind='area', points=[[0,0,0],[3,0,0],[0,0,4]], normal=[0,1,0], watch=ref)
        hide = dict(op='hide', on='enter', target=ref)
        first = dict(id=str(uuid4()), name='检查点', enabled=True, region=area,
                     actions=[hide, dict(hide, op='isolate'), dict(on='leave', op='restore')])
        sphere = dict(kind='camera', center=[1,2,3], radius=3.5)
        second = dict(first, id=str(uuid4()), region=sphere, actions=[dict(op='signal', name='到达', on='enter')])
        self.doc.update(format='nbim2.scene/1', triggers=[first, second])
        self.save()
        for bad in [dict(second,id=first['id']), dict(second,region=dict(sphere,radius=-1)),
                    dict(second,region=dict(area,normal=[0,0,0])), dict(second,region=dict(area,watch=dict(ref,globalId='na'))),
                    dict(second,actions=[dict(hide,target=dict(ref,instance=str(uuid4())))]),
                    dict(second,actions=[dict(op='play',on='enter',motion=str(uuid4()))]),
                    dict(second,actions=[dict(op='device',on='leave')]), dict(second,actions=[dict(hide,script='foo')]),
                    dict(second,inside=True), dict(second,subscene=str(uuid4()))]:
            invalid = dict(self.doc, triggers=[first, bad])
            self.assertEqual(self.browser.post(self.root+'scenes',invalid,content_type='application/json').status_code,422)
        self.assertEqual(Scene.objects.count(),1)

    def test_shapes_round_trip_and_namespace(self):
        poly = dict(id=str(uuid4()), name='屋顶平台', kind='area', color='#07b678', opacity=.65,
                    points=[[0,8,0],[6,8,0],[5,8,-4],[2,8,-2],[0,8,-3]])
        def shape(kind, **kw):
            return dict(poly, id=str(uuid4()), kind=kind, **kw)
        silk = shape('line', speed=0, width=.15)
        water = shape('water', speed=1, spacing=1.5, angle=45)
        radar = shape('radar', speed=90, sweep=120, radius=15, points=[[0,1,0]])
        spray = shape('spray', speed=5, width=8, height=4, depth=.5, angle=90, points=[[7,1,0]])
        heat = shape('heatmap', points=[[2,1,0],[2,1,0],[1,1,1]], weights=[1.25,2,3], radius=7.5,
                     height=0, range=[0,5], wireframe=False,
                     gradient=[dict(at=.2,color='#0562ec'),dict(at=1,color='#eb374a')])
        member = dict(id=str(uuid4()), bottom=[0,1,0], top=[3,5,0], color='#5e5dff')
        batch = dict(kind='batch', id=str(uuid4()), name='斜撑', profile={'radius':.4}, members=[member], opacity=1)
        self.doc.update(format='nbim2.scene/1', instances=[], shapes=[
            poly, shape('extrusion', height=3, outline='#5e5dff'), silk, water, batch, radar, spray, heat,
            shape('fence', height=2, speed=.5, closed=False), shape('trail', speed=-1, width=.3)])
        saved = self.root+self.save()
        self.assertEqual(self.browser.get(saved).json()['document'], self.doc)
        for bad in [poly, dict(water, points=[[0,1,0],[1,2,2],[3,3,2]]), dict(silk, width=-1),
                    dict(heat, weights=[1,2]), dict(heat, radius=0), dict(heat, range=[5,5]),
                    dict(heat, gradient=heat['gradient'][::-1]), dict(heat, gradient=[dict(at=0,color='url()')]),
                    dict(heat, points=[[2,1,0],[2,1,0],[1,2,1]]), dict(heat, algorithm='script'),
                    dict(silk, points=[[0,0,0]]), dict(radar, points=poly['points']), dict(radar, sweep=0),
                    dict(spray, speed=11), dict(spray, depth=0), dict(spray, src='file:///'),
                    dict(batch, members=[member, member]), dict(batch, members=[dict(member, top=member['bottom'])]),
                    dict(batch, profile={'radius':0}), dict(batch, profile={'vertices':[[0,0],[1,1]]}),
                    dict(batch, members=[dict(member, url='file:///')]),
                    dict(silk, points=[[0,0,0]]*2), dict(silk, subscene=str(uuid4())),
                    dict(water, script='test'), dict(water, color='url()'), dict(silk, opacity=1.1)]:
            invalid = dict(self.doc, shapes=[poly,bad])
            self.assertEqual(self.browser.post(self.root+'scenes',invalid,content_type='application/json').status_code,422)
        self.assertEqual(Scene.objects.count(),1)

    def test_daylight_settings_are_scene_data(self):
        sky = dict(kind='sky', turbidity=4, rayleigh=1.6, mieCoefficient=.01, mieDirectionalG=.76, clouds=.37)
        sun = dict(color='#ffe7b4', intensity=4.8, azimuth=131.3, elevation=-7)
        fog = dict(color='#88aacc', near=12, far=128)
        env = dict(background=sky, sun=sun, fog=fog, shadow=dict(span=156.5, intensity=.75), tone=dict(operator='agx', exposure=.75),
                   hemisphere=dict(sky='#fafafa', ground='#782821', intensity=.6))
        self.doc.update(format='nbim2.scene/1', instances=[], environment=env)
        saved = self.root+self.save()
        self.assertEqual(self.browser.get(saved).json()['document'], self.doc)
        moment = dict(longitude=-105.1786, latitude=39.742476, at='2003-10-17T12:30:30-07:00')
        env['sun'] = dict(sun, moment=moment, azimuth=-165.66094, elevation=39.89252)
        self.assertEqual(self.browser.get(self.root+self.save()).json()['document'], self.doc)
        rain = dict(enabled=True, color='#ffcc99', opacity=.6, speed=1.25, density=3, size=.3, angle=350)
        env.update(fog=dict(color='#dfeede', density=.004), rain=rain, snow=dict(rain, enabled=False))
        self.assertEqual(self.browser.get(self.root+self.save()).json()['document'], self.doc)
        for patch in [dict(sun=dict(sun, elevation=93)), dict(fog=dict(fog, far=10)),
                      dict(fog=dict(fog, density=.5)), dict(fog=dict(env['fog'], near=1)),
                      dict(rain=dict(rain, speed=-1)), dict(snow=dict(rain, opacity=2)),
                      dict(sun=dict(sun, moment=dict(moment, latitude=91))),
                      dict(sun=dict(sun, moment=dict(moment, at='2003-10-17T12:30:30'))),
                      dict(shadow=dict(span=0, intensity=.8)), dict(shadow=dict(span=22, intensity=2)),
                      dict(background=dict(sky, url='https://invalid.example/sky')),
                      dict(tone=dict(operator='aces', exposure=-1))]:
            doc = dict(self.doc, environment={**env, **patch})
            self.assertEqual(self.browser.post(self.root+'scenes', doc, content_type='application/json').status_code,422)

    def test_registered_image_permission(self):
        from django.core.management.base import CommandError
        from .models import MediaSource
        project = Project.objects.get(pk=Version.objects.get(pk=self.model["version"]).asset.project_id)
        site = "http://127.0.0.1:7451"
        endpoint = site + "/zone.jpg"
        for address in (site+"/zone.js", site+"/zone.png?signature=test", "https://u@example.invalid/p.png"):
            with self.assertRaises(CommandError):
                call_command("register_media", project.id, address, stdout=StringIO())
        call_command("register_media", project.id, endpoint, stdout=StringIO())
        self.assertTrue(MediaSource.objects.filter(project=project, endpoint=endpoint).exists())
        other, root, _ = seed()
        data = {"imageUrl": endpoint}
        self.assertEqual(other.post(root+"versions", data).status_code, 404)
        self.assertEqual(other.post(self.root+"versions", data).status_code, 404)
        self.assertEqual(Client().post(self.root+"versions", data).status_code, 401)
        for address in (site+"/zone2.jpg", endpoint+"?name=zone.jpg", site+"/zone.jpg/child"):
            self.assertEqual(self.browser.post(self.root+"versions", {"imageUrl":address}).status_code, 404)
        Membership.objects.filter(project=project).update(edit=False)
        self.assertEqual(self.browser.post(self.root+"versions", data).status_code, 403)

    def test_registered_model_is_scoped_to_the_project_and_file(self):
        from .models import Conversion, MediaSource
        project = self.root.split("/")[-2]
        origin = "http://127.0.0.1:7451/"
        for path in ("building%2Fhidden.glb", "%00.fbx", "chair.gltf?q=1", "scene.bin"):
            with self.assertRaises(CommandError):
                call_command("register_media", project, origin + path, stdout=StringIO())
        address = origin + "%E6%A4%85%E5%AD%90.glb"
        call_command("register_media", project, address, stdout=StringIO())
        catalog = self.browser.get(self.root).json()
        self.assertNotIn(address, json.dumps(catalog))
        [item] = catalog["modelSources"]
        self.assertEqual(item["name"], "椅子.glb")
        foreign, other, _ = seed()
        for form in [{"modelUrl":address}, {"modelSource":item["id"]}]:
            self.assertEqual(foreign.post(other+"versions",form).status_code,404)
            self.assertEqual(foreign.post(self.root+"versions",form).status_code,404)
            self.assertEqual(self.browser.post(self.root+"versions",dict(form,file=upload())).status_code,400)
        for form in [{"imageUrl":address},{"modelSource":str(uuid4())},{"modelUrl":address+"?query"}]:
            self.assertEqual(self.browser.post(self.root+"versions",form).status_code,404)
        job = self.browser.post(self.root+"versions", {"modelSource":item["id"]}, HTTP_PREFER="respond-async")
        self.assertEqual(job.status_code,202)
        row = Conversion.objects.get(id=job.json()["id"])
        MediaSource.objects.filter(pk=item["id"]).delete()
        with self.assertRaises(ingest.ModelSourceUnavailable):
            ingest.convert.call(str(row.id))
        self.assertFalse(self.browser.get(self.root).json()["graphics"])
        Membership.objects.filter(project_id=project).update(edit=False)
        self.assertEqual(self.browser.post(self.root+"versions",{"modelUrl":address}).status_code,403)

    def check_projection(self, version, kind):
        objects = json.loads(streamed(self.browser.get(self.parts+'objects.json')))['objects']
        gid = next(o['globalId'] for o in objects if o['geometry'])
        pose = dict(position=[0,50,0], rotation=[0,0,0,1])
        instance = dict(pose, id=str(uuid4()), version=self.model['version'], scale=[1,1,1])
        target = dict(instance=instance['id'], version=instance['version'], globalId=gid)
        media = dict(kind=kind, version=version)
        item = dict(pose, id=str(uuid4()), name='施工区域', targets=[target], media=media,
                    fov=64.5, opacity=.78, aspect=1.6, scale=1, far=150, helper=True)
        doc = dict(self.doc, format='nbim2.scene/1', instances=[instance])
        for delta, code in [({},201), (dict(targets=[]),422), (dict(targets=[dict(target,globalId='unknown')]),422),
                            (dict(targets=[dict(target,version=str(uuid4()))]),422), (dict(id=instance['id']),422),
                            (dict(rotation=[0,0,0,0]),422), (dict(media=dict(media,version=str(uuid4()))),404),
                            (dict(media=dict(media,kind='video' if kind=='image' else 'image')),404)]:
            doc['projectors'] = [dict(item, **delta)]
            response = self.browser.post(self.root+'scenes', doc, content_type='application/json')
            self.assertEqual(response.status_code,code,response.content[:180])
            if code == 201:
                self.assertEqual(response.json()['document'],doc)

    def test_video_permissions_ranges_and_marks(self):
        from shutil import which
        folder = settings.LAB / 'samples' / 'videos'
        if not which('ffprobe') or not (folder / 'flower.mp4').exists():
            self.skipTest('Install ffprobe and run python -m checks.engineering videos')
        other, root, _ = seed()
        def publish(name, content, **kwargs):
            return self.browser.post(self.root+'versions', dict(file=SimpleUploadedFile(name, content), **kwargs))
        data = (folder / 'flower.mp4').read_bytes()
        first = publish('入场.mp4', data).json()
        second = publish('入场.webm', (folder / 'flower.webm').read_bytes(), asset=first['asset']).json()
        self.assertEqual(self.browser.get(self.root).json()['videos'], [first, second])
        self.assertEqual([v['stats']['schema'] for v in [first,second]], ['MP4','WEBM'])
        self.assertEqual(first['stats']['codec'], 'h264')
        self.assertEqual(second['stats']['codec'], 'vp8')
        self.check_projection(first['version'], 'video')
        self.assertEqual(publish('invalid.mp4', b'#EXTM3U').status_code, 422)
        self.assertEqual(publish('renamed.mp4', b'<body/>').status_code, 422)
        path = 'versions/'+first['version']+'/source.video'
        self.assertEqual(other.get(root+path, HTTP_RANGE='bytes=0-').status_code, 404)
        self.assertEqual(other.get(self.root+path).status_code, 404)
        self.assertEqual(Client().get(self.root+path, HTTP_RANGE='bytes=0-').status_code, 401)
        res = self.browser.get(self.root+path)
        self.assertEqual(res['Content-Type'], 'video/mp4')
        self.assertEqual(res['Accept-Ranges'], 'bytes')
        self.assertEqual(streamed(res), data)
        size = len(data)
        for spec,start,stop in [('0-0',0,1),('7-16',7,17),('-23',size-23,size),('50-',50,size),
                                ('60-999999999',60,size)]:
            res = self.browser.get(self.root+path, HTTP_RANGE='bytes='+spec)
            self.assertEqual(res.status_code, 206)
            self.assertEqual(res['Content-Range'], f'bytes {start}-{stop-1}/{size}')
            self.assertEqual(int(res['Content-Length']), stop-start)
            self.assertEqual(streamed(res), data[start:stop])
        for spec in [f'{size}-','-0','5-3']:
            res = self.browser.get(self.root+path, HTTP_RANGE='bytes='+spec)
            self.assertEqual(res.status_code, 416)
            self.assertEqual(res['Content-Range'],f'bytes */{size}')
        tag = dict(id=str(uuid4()), name='入场', position=[0,0,0], offset=[0,0], icon='info',
                   source=dict(kind='text',text=''),color='#ffffff',background='#10202a',fontSize=13,action='video')
        for patch, status in [({},422), (dict(video='file:///sample.mp4'),422),
                              (dict(video=self.model['version']),404), (dict(video=first['version']),201)]:
            doc = dict(self.doc, format='nbim2.scene/1', instances=[], labels=[dict(tag, **patch)])
            self.assertEqual(self.browser.post(self.root+'scenes',doc,content_type='application/json').status_code,status)
        self.assertEqual(other.post(root+'scenes',doc,content_type='application/json').status_code,404)
        project = Version.objects.get(pk=first['version']).asset.project_id
        endpoint = 'http://127.0.0.1:7451/flower.mp4'
        call_command('register_media', project, endpoint, stdout=StringIO())
        self.assertEqual(other.post(root+'versions',{'videoUrl':endpoint}).status_code,404)
        self.assertEqual(self.browser.post(self.root+'versions',{'imageUrl':endpoint}).status_code,404)
        Membership.objects.filter(project=project).update(edit=False)
        self.assertEqual(self.browser.post(self.root+'versions',{'videoUrl':endpoint}).status_code,403)
        self.assertEqual(streamed(self.browser.get(self.root+path,HTTP_RANGE='bytes=0-3')),data[:4])

    def test_display_templates_are_project_designs_not_saved_scene_state(self):
        label = dict(width=200, height=65, html="<strong>{{value}}</strong>", css="strong{color:#cff}")
        series = [dict(color="#91bffa", source=dict(kind="quantity", path=["Qto_WindowBaseQuantities", "Area"]))]
        widget = dict(kind="combo", name="窗宽与面积", box=dict(x=0.9, y=0, width=300, height=220),
                      background="#162532", color="#ddeeff", accent="#5384cf", fontSize=13,
                      source=dict(kind="attribute", name="OverallWidth"), series=series, action="focus")
        other, root, _ = seed()

        def put(kind, key, design, client=self.browser, base=self.root):
            return client.put(base+"templates/"+kind+"/"+key, dict(name="原样", design=design),
                              content_type="application/json")

        for kind, design in (("label", label), ("widget", widget)):
            path = "templates/"+kind
            key = str(uuid4())
            self.assertEqual(put(kind,key,design,other).status_code, 404)
            self.assertEqual(put(kind,key,design).status_code, 201)
            self.assertEqual(put(kind,key,design).status_code, 200)
            self.assertEqual(put(kind,key,dict(design, **({"css": ""} if kind == "label" else {"name": ""}))).status_code, 409)
            self.assertEqual(self.browser.get(self.root+path).json(), {
                "items": [dict(name="原样", key=key, design=design)], "images": [], "videos": []})
            self.assertEqual(Client().get(self.root+path).status_code, 401)
            self.assertEqual(other.get(self.root+path).status_code, 404)
            self.assertEqual(other.get(root+path).json()["items"], [])
        for field in ("id", "subscene", "scope", "visible", "values", "token"):
            self.assertEqual(put("widget",str(uuid4()),dict(widget, **{field: "selection"})).status_code, 422)
        for unsafe in (dict(html="<script></script>"),dict(css="@import 'x';"),dict(target={}),dict(html='<img src="x">')):
            self.assertEqual(put("label",str(uuid4()),dict(label, **unsafe)).status_code, 422)
        source = settings.LAB / "samples/images/mud_cracked_dry_03_diff_1k.jpg"
        image = self.browser.post(self.root+"versions", {
            "file": SimpleUploadedFile(source.name, source.read_bytes())}).json()
        card = dict(label, image=image["version"], html='<img src="{{image}}">')
        self.assertEqual(put("label",str(uuid4()),card,other,root).status_code, 404)
        self.assertEqual(put("label",str(uuid4()),card).status_code, 201)
        self.assertEqual(self.browser.get(self.root+"templates/label").json()["images"], [image])
        self.assertEqual(put("label",str(uuid4()),dict(card,image=self.model["version"])).status_code, 404)
        Membership.objects.update(edit=False)
        self.assertEqual(put("label",str(uuid4()),card).status_code, 403)
        self.assertEqual(self.browser.get(self.root+"templates/widget").status_code, 200)
        self.assertFalse(Scene.objects.exists())

    def test_project_materials_are_immutable_and_bind_exact_image_versions(self):
        source = settings.LAB / "samples/images/mud_cracked_dry_03_diff_1k.jpg"
        def publish(**kwargs):
            response = self.browser.post(self.root+"versions", {
                "file": SimpleUploadedFile(source.name, source.read_bytes()), **kwargs})
            self.assertEqual(response.status_code, 201)
            return response.json()
        first = publish()
        key = str(uuid4())
        path = "materials/" + key
        data = {"name": "陶土", "edit": {"roughness": .65, "color": "#ba6938",
                "textures": {"baseColor": first["version"], "normal": None}}}
        def put(client, root, body):
            return client.put(root+path, body, content_type="application/json")
        other, root, _ = seed()
        self.assertEqual(other.get(self.root+"materials").status_code, 404)
        self.assertEqual(put(other, self.root, data).status_code, 404)
        self.assertEqual(put(other, root, data).status_code, 404)
        self.assertEqual(put(self.browser, self.root, data).status_code, 201)
        self.assertEqual(put(self.browser, self.root, data).status_code, 200)
        self.assertEqual(put(self.browser, self.root, dict(data, name="B")).status_code, 409)
        for edit in ({"roughness": 1.1}, {"color": "red"}, {"textures": {"normal": "url"}},
                     {"textures": {"metal": None}}, {"html": "a"}):
            self.assertEqual(put(self.browser, self.root, dict(data, edit=edit)).status_code, 422)
        self.assertEqual(put(self.browser, self.root, dict(data, edit={
            "textures": {"normal": self.model["version"]}})).status_code, 404)
        publish(asset=first["asset"])
        Membership.objects.update(edit=False)
        self.assertEqual(put(self.browser, self.root, data).status_code, 403)
        self.assertEqual(self.browser.get(self.root+"materials").json(),
                         {"items": [dict(data, key=key)], "images": [first]})
        self.assertEqual(other.get(root+"materials").json(), {"items": [], "images": []})
        self.assertFalse(Scene.objects.exists())

    def test_image_versions_are_private_and_immutable(self):
        from PIL import Image
        data = BytesIO()
        Image.new("RGBA", (32, 16), (210, 116, 112, 40)).save(data, format="PNG")
        original = data.getvalue()
        def publish(name, content, **kwargs):
            return self.browser.post(self.root+'versions', dict(file=SimpleUploadedFile(name, content), **kwargs))
        first = publish('全景.png', original).json()
        hdr = b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 4 +X 8\n" + (b"\x02\x02\x00\x08"+b"\x88\x80"*4)*4
        second = publish('环境.hdr', hdr, asset=first["asset"]).json()
        images = self.browser.get(self.root).json()["images"]
        self.assertEqual(images, [first, second])
        self.assertEqual(first["stats"]["schema"], "PNG")
        self.assertEqual(second["stats"]["schema"], "RGBE")
        self.check_projection(first['version'], 'image')
        self.assertNotEqual(first["version"], second["version"])
        path = "versions/"+first["version"]+"/source.image"
        res = self.browser.get(self.root+path)
        self.assertEqual(res["Content-Type"], "image/png")
        self.assertEqual(streamed(res), original)
        self.assertEqual(publish('bad.hdr', hdr[:-1]).status_code, 422)
        self.assertEqual(publish('bad.png', b'<html>bad</html>').status_code, 422)
        self.assertEqual(publish('a.png', original, asset=self.model['asset']).status_code, 404)
        self.assertEqual(self.browser.get(self.root).json()["images"], images)
        image = dict(version=first["version"], rotation=28.5, intensity=.25)
        bg = dict(kind='image', intensity=.8, blur=.2)
        self.doc.update(format='nbim2.scene/1', instances=[], environment=dict(image=image, background=bg))
        self.save()
        other, root, _ = seed()
        self.assertEqual(other.get(root+path).status_code, 404)
        self.assertEqual(other.get(self.root+path).status_code, 404)
        self.assertEqual(other.post(root+'scenes', self.doc, content_type='application/json').status_code, 404)
        square = BytesIO()
        Image.new("RGB", (16,16)).save(square, format="PNG")
        version = publish("西.png", square.getvalue()).json()["version"]
        cube = dict.fromkeys(("px","nx","py","ny","pz","nz"), version)
        for faces, status in [(cube,201), (dict(cube, ny=first["version"]),422),
                              (dict(cube, px=self.model["version"]),404),
                              (dict(cube, extra=version),422), ({"px":version},422)]:
            sky = dict(self.doc, environment=dict(image=dict(faces=faces, rotation=0, intensity=1), background=bg))
            self.assertEqual(self.browser.post(self.root+'scenes', sky, content_type='application/json').status_code, status)
            if status == 201:
                self.assertEqual(other.post(root+'scenes', sky, content_type='application/json').status_code, 404)
                sky["environment"]["image"]["version"] = version
                self.assertEqual(self.browser.post(self.root+'scenes', sky, content_type='application/json').status_code, 422)
        patch = dict(id=str(uuid4()), name='边界', kind='area', opacity=.9, color='#ffffff',
                     points=[[0,1,1],[2,1,2],[4,1,0]], texture=first['version'])
        drawing = dict(self.doc, shapes=[patch])
        drawing.pop("environment")
        self.assertEqual(self.browser.post(self.root+'scenes', drawing, content_type='application/json').status_code, 201)
        self.assertEqual(other.post(root+'scenes', drawing, content_type='application/json').status_code, 404)
        pin = dict(id=str(uuid4()), name="入场", position=[0,1.6,0], image=first["version"], yaw=94, pitch=-6, fov=72)
        pano = dict(self.doc, panoramas=[pin])
        pano.pop("environment")
        self.assertEqual(self.browser.post(self.root+'scenes', pano, content_type='application/json').status_code, 201)
        self.assertEqual(other.post(root+'scenes', pano, content_type='application/json').status_code, 404)
        tag = dict(id=str(uuid4()), name='地表', position=[0,0,0], offset=[0,-36], icon='none',
                   source=dict(kind='text',text=''),color='#ffffff',background='#10202a',fontSize=13,action='focus')
        for version, status in [(first["version"],201),(second["version"],422)]:
            tag["card"] = dict(css="img{width:64px}",html='<img src="{{image}}">',width=64,height=32,image=version)
            case = dict(self.doc, labels=[tag])
            case.pop('environment')
            self.assertEqual(self.browser.post(self.root+'scenes',case,content_type='application/json').status_code,status)
            self.assertEqual(other.post(root+'scenes',case,content_type='application/json').status_code,404)
            sprite = {"image":version,"rotation":60,"opacity":.85}
            label = dict(tag, billboard=dict(width=8, offset=[0,0,0], sprite=sprite))
            case = dict(case, labels=[label])
            self.assertEqual(self.browser.post(self.root+'scenes',case,content_type='application/json').status_code,422)
            del label["card"]
            self.assertEqual(self.browser.post(self.root+'scenes',case,content_type='application/json').status_code,status)
            self.assertEqual(other.post(root+'scenes',case,content_type='application/json').status_code,404)
        for changes, status in [(dict(pitch=-91),422), (dict(fov=180),422), (dict(subscene=str(uuid4())),422),
                                (dict(image=self.model['version']),404), (dict(id=patch['id']),422)]:
            case = dict(drawing, panoramas=[dict(pin, **changes)])
            self.assertEqual(self.browser.post(self.root+'scenes', case, content_type='application/json').status_code, status)
        for image_id, status in [(self.model["version"],404), ("https://example.invalid/track.jpg",422)]:
            patch.update(kind="trail", width=.4, speed=-2, texture=image_id)
            self.assertEqual(self.browser.post(self.root+'scenes', drawing, content_type='application/json').status_code, status)
        for env, status in [(dict(background=bg),422), (dict(image=dict(image,version=self.model['version'])),404),
                            (dict(image=dict(image,url='data:image/png;base64,')),422)]:
            self.assertEqual(self.browser.post(self.root+'scenes', dict(self.doc,environment=env),
                                               content_type='application/json').status_code, status)
        Membership.objects.filter(project_id=Version.objects.get(pk=first["version"]).asset.project_id).delete()
        self.assertEqual(self.browser.get(self.root+path).status_code, 404)

    def test_primitive_templates_use_shared_definitions_and_authorized_textures(self):
        from .urls import PRIMITIVES
        spec = PRIMITIVES["types"]["box"]
        geometry = dict(type="box", parameters=dict(spec["parameters"], width=1.82, heightSegments=4))
        mesh = dict(kind="primitive", id=str(uuid4()), version=spec["version"], geometry=geometry,
                    materials={"surface":{"color":"#d2cecc"}}, position=[0,0,0], rotation=[0,0,0,1], scale=[1,1,1])
        self.doc.update(format="nbim2.scene/1", instances=[mesh])
        saved = self.root+self.save()
        self.assertEqual(self.browser.get(saved).json()["document"], self.doc)

        def submit(**change):
            return self.browser.post(self.root+'scenes', dict(self.doc, instances=[dict(mesh, **change)]),
                                     content_type='application/json').status_code

        for field in [dict(type="node"), dict(parameters={}), dict(type="sphere")]:
            self.assertEqual(submit(geometry=dict(geometry, **field)), 422)
        for change in [dict(width=0), dict(widthSegments=1.2), dict(depthSegments=99999), dict(method=2)]:
            self.assertEqual(submit(geometry=dict(geometry, parameters=dict(geometry['parameters'], **change))), 422)
        self.assertEqual(submit(version=self.model['version']), 422)
        self.assertEqual(submit(nodes={}), 422)
        self.assertEqual(submit(materials={"slot":{}}), 422)
        self.assertEqual(submit(materials={"surface":{"sheen":.6, "sheenColor":"#bb1cf2",
                            "clearcoat":1, "ior":1.52, "iridescenceThicknessMaximum":670,
                            "transmission":.7, "thickness":.25}}), 201)
        for change in (dict(sheen=1.2), dict(attenuationDistance=0), dict(specularColor=0),
                       dict(ior=.2), dict(clearcoat=-.4), dict(thickness=-.1)):
            self.assertEqual(submit(materials={"surface":change}), 422)
        self.assertEqual(submit(materials={"surface":{"textures":{"baseColor":self.model["version"]}}}), 404)
        self.assertEqual(submit(materials={"surface":{"samplers":{
            "normal":{"scaleX":-1,"scaleY":.5},"occlusion":{"intensity":0},
            "sheenColor":{"wrapU":"mirror","repeatV":-30}}}}), 201)
        for slot, data in (("normal", {"wrapV":"edge"}), ("baseColor", {"scaleY":1}),
                           ("clearcoatNormal", {"intensity":1}), ("unknown", {})):
            self.assertEqual(submit(materials={"surface":{"samplers":{slot:data}}}), 422)
        for kind, label in (("tube", "path"), ("lathe", "profile")):
            definition = PRIMITIVES["types"][kind]
            shape = dict(type=kind, parameters=definition["parameters"])
            def upload(data):
                return submit(version=definition["version"], geometry=data)
            self.assertEqual(upload(shape), 422)
            shape[label] = definition[label]
            self.assertEqual(upload(shape), 201)
            self.assertEqual(submit(geometry={**geometry, label: definition[label]}), 422)
            if kind == "tube":
                for bad in (dict(points=[[1,0,1],[1,0,1]]), dict(curveType="unknown"), dict(tension="0")):
                    self.assertEqual(upload({**shape, "path": {**definition["path"], **bad}}), 422)
            else:
                for bad in ([[0,0],[0,1]], [[0,0],[-1,1]], [[0,0,0],[1,1]]):
                    self.assertEqual(upload({**shape, "profile": bad}), 422)

    def test_lights_have_independent_identity_and_no_asset_reference(self):
        lamp = dict(id=str(uuid4()), name='灯', kind='directional', position=[1,2,3], rotation=[0,0,0,1],
                    color='#ffeeaa', intensity=2.2)
        point = dict(lamp, id=str(uuid4()), kind='point', distance=12, intensity=248)
        spot = dict(point, id=str(uuid4()), kind='spot', cone=24.5, penumbra=.26, visible=False)
        self.doc.update(format='nbim2.scene/1', instances=[], lights=[lamp,point,spot],
                        environment={'ambient':dict(color='#778899', intensity=.2)})
        saved = self.root+self.save()
        self.assertEqual(self.browser.get(saved).json()['document'], self.doc)
        for invalid in [lamp, dict(point, distance=-1), dict(spot, cone=95), dict(spot, penumbra=-.5),
                        dict(point, rotation=[0,0,0,0]), dict(point, subscene=str(uuid4())), dict(point, version=str(uuid4()))]:
            self.assertEqual(self.browser.post(self.root+'scenes', dict(self.doc, lights=[lamp,invalid]),
                                               content_type='application/json').status_code,422)

    def test_material_animation_belongs_to_the_correct_version_and_surface(self):
        model = self.browser.post(self.root+"versions", {"file": upload()}).json()
        url = self.root+"versions/"+model["version"]+"/objects.json"
        objects = json.loads(streamed(self.browser.get(url)))["objects"]
        guid = "0ZTBBPo6f6bxqV2K7Oelrq"
        slot = next(o["renderMaterials"][0] for o in objects if o["globalId"] == guid)
        instance = dict(id=str(uuid4()), version=model["version"], position=[0]*3, rotation=[0, 0, 0, 1], scale=[1]*3)
        target = dict(instance=instance["id"], version=model["version"], globalId=guid)
        track = dict(id=str(uuid4()), name="颜色", kind="material", target=target, slot=slot, channel="color", loop="once",
                     keys=[dict(at=0, value="#ff3344"), dict(at=2, value="#0198de", ease="smooth")])
        shine = dict(track, id=str(uuid4()), channel="emissiveIntensity", keys=[dict(at=0, value=3)])
        self.doc.update(format="nbim2.scene/1", instances=[instance], motions=[track, shine])
        self.assertEqual(self.browser.get(self.root+self.save()).json()["document"], self.doc)
        for invalid in [dict(track, slot=str(uuid4())), dict(track, target=dict(target, globalId="3zR0BOEcLADRKln4HYporH")),
                        dict(track, target=dict(target, version=self.model["version"])), dict(track, channel="opacity"),
                        dict(shine, channel="opacity"), dict(shine, channel="color"), dict(shine, channel="normal"),
                        dict(track, channel="sheenColor"), dict(shine, channel="thickness"),
                        dict(shine, keys=[dict(at=1, value=-.1)])]:
            response = self.browser.post(self.root+"scenes", dict(self.doc, motions=[invalid]),
                                         content_type="application/json")
            self.assertEqual(response.status_code, 422)

    def test_light_animation_state_matches_a_real_fixture(self):
        key = str(uuid4())
        state = dict(kind="spot", rotation=[0, 0, 0, 1], position=[0, 6, 0], color="#ffc038",
                     intensity=150, distance=20, cone=25, penumbra=.1)
        motion = dict(id=str(uuid4()), name="扫光", kind="light", light=key, loop="once",
                      keys=[dict(at=0, state=state, visible=False), dict(at=2, state=dict(state, cone=38), ease="smooth")])
        self.doc.update(format="nbim2.scene/1", instances=[], lights=[dict(state, id=key, name="灯")], motions=[motion])
        self.assertEqual(self.browser.get(self.root+self.save()).json()["document"], self.doc)
        point = {k:v for k,v in state.items() if k not in ("cone", "penumbra")}
        for change in [dict(light=str(uuid4())), dict(keys=[dict(at=1, state=dict(state, id=key))]),
                       dict(keys=[dict(at=1, state=dict(state, rotation=[0, 0, 1, 1]))]),
                       dict(keys=[dict(at=1, state=dict(state, cone=100))]),
                       dict(keys=[dict(at=1, state=dict(point, kind="point"))])]:
            response = self.browser.post(self.root+"scenes", dict(self.doc, motions=[dict(motion, **change)]),
                                         content_type="application/json")
            self.assertEqual(response.status_code, 422)

    def test_viewpoints_round_trip_without_external_screenshots(self):
        camera = dict(eye=[8, 11, 7], target=[1, 0, 3], orthoHeight=12.25, fov=34, clip=dict(near=.02, far=140))
        item = dict(id=str(uuid4()), name="屋面", camera=camera,
                    note=dict(point=[1.1, 4, 3], text="纤细边框", color="#10c6b1"))
        self.doc.update(camera=camera, viewpoints=[item], home=item["id"])
        saved = self.root+self.save()
        self.assertEqual(self.browser.get(saved).json()['document'], self.doc)
        perspective = {key: value for key, value in camera.items() if key != "orthoHeight"}
        for view in (dict(camera, clip=dict(near=0, far=5)), dict(perspective, clip=dict(near=.1, far="auto"))):
            response = self.browser.post(self.root+'scenes', dict(self.doc, camera=view), content_type='application/json')
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.json()["document"]["camera"], view)
        for patch in (dict(home=str(uuid4())), dict(viewpoints=[item, item]),
                      dict(camera={**camera, "orthoHeight": 0}), dict(camera={**camera, "fov": 180}),
                      dict(camera=dict(perspective, clip=dict(near=0, far=5))),
                      dict(camera=dict(camera, clip=dict(near=-1, far=5))),
                      dict(camera=dict(perspective, clip=dict(near=0, far="auto"))),
                      dict(camera=dict(camera, clip=dict(near=.1, far="20"))),
                      dict(viewpoints=[dict(item, camera=dict(camera, clip=dict(near=5, far=5)))]),
                      dict(instances=[dict(self.doc["instances"][0], focusView=dict(camera, clip=dict(near=9, far=5)))]),
                      dict(viewpoints=[{**item, "thumbnail": "https://invalid.example/track.jpg"}])):
            r = self.browser.post(self.root+'scenes', {**self.doc, **patch}, content_type='application/json')
            self.assertEqual(r.status_code, 422)

    def test_selection_sets_are_scoped_to_placements_and_version(self):
        obj = json.loads(streamed(self.browser.get(self.parts+'objects.json')))['objects'][0]
        placement = self.doc['instances'][0]
        group = dict(instance=placement['id'], version=placement['version'], ids=[obj['globalId']])
        item = dict(id=str(uuid4()), name='源对象', groups=[group])
        self.doc['sets'] = [item]
        saved = self.root+self.save()
        self.assertEqual(self.browser.get(saved).json()['document'], self.doc)
        for patch in ({'instance':str(uuid4())}, {'version':str(uuid4())}, {'ids':['unknown']}, {'token':'no'}):
            invalid = {**self.doc, 'sets':[{**item, 'groups':[{**group, **patch}]}]}
            self.assertEqual(self.browser.post(self.root+'scenes', invalid, content_type='application/json').status_code,422)

    def test_widget_bindings_only_save_display_configuration(self):
        item = dict(id=str(uuid4()), name="窗宽", box=dict(x=0.9, y=0, width=300, height=220),
                    background="#162532", color="#ddeeff", accent="#5384cf", fontSize=13)
        gauge = dict(item, kind="gauge", min=0, max=8, digits=2, scope="selection", whenSelected=True,
                     source=dict(kind="attribute", name="OverallWidth"), action="select")
        note = dict(item, id=str(uuid4()), kind="note", text="建筑")
        table = dict(item, id=str(uuid4()), kind="list", scope=dict(set=str(uuid4())),
                     source=dict(kind="input", channel="width"), action="event")
        series = [dict(color="#91bffa", source=dict(kind="quantity", path=["Qto_WindowBaseQuantities", "Area"]))]
        combo = dict(table, id=str(uuid4()), kind="combo", series=series)
        scrolling = dict(table, id=str(uuid4()), kind="scrollList", interval=2500)
        live = dict(item, id=str(uuid4()), kind="live")
        self.doc["widgets"] = [gauge, note, table, combo, scrolling, live]
        saved = self.root+self.save()
        self.assertEqual(self.browser.get(saved).json()["document"], self.doc)
        for patch in (dict(max=0), dict(digits=-1), dict(values=[]), dict(source=dict(kind="url", url="")),
                      dict(action="script"), dict(id=note["id"]), dict(scope=dict(instance=note["id"]))):
            invalid = {**self.doc, "widgets": [{**gauge, **patch}, note]}
            self.assertEqual(self.browser.post(self.root+"scenes", invalid, content_type="application/json").status_code, 422)
        invalid = dict(combo, series=[dict(series[0], source=dict(kind="script"))])
        rejected = self.browser.post(self.root+"scenes", {**self.doc, "widgets": [invalid]}, content_type="application/json")
        self.assertEqual(rejected.status_code, 422)
        for widget, status in ((dict(live, url="stream"), 422), (dict(live, device="camera"), 422),
                               (dict(live, kind="video", video=str(uuid4())), 404),
                               (dict(live, kind="image", image=str(uuid4())), 404)):
            rejected = self.browser.post(self.root+"scenes", {**self.doc, "widgets": [widget]},
                                         content_type="application/json")
            self.assertEqual(rejected.status_code, status)

    def test_no_runtime_data_or_execution_in_scene(self):
        def post(doc):
            return self.browser.post(self.root+'scenes',doc,content_type='application/json')
        for patch in ({'format':'future/9'},{'selected':[]},{'token':'forbidden'},
                      {'script':'forbidden'},{'instances':self.doc['instances']*2}):
            self.assertEqual(post({**self.doc,**patch}).status_code,422)
        rule={'property':['Pset_SlabCommon','IsExternal'],'equals':True,'enabled':True,'on':'load',
              'color':'#6080ca','instance':str(uuid4())}
        self.assertEqual(post({**self.doc,'rules':[rule]}).status_code,422)
        rule['instance']=self.doc['instances'][0]['id']
        self.assertEqual(post({**self.doc,'rules':[rule]}).status_code,201)
        flow = dict(instance=rule['instance'], id=str(uuid4()), enabled=True, on='input',
                    channel='height', condition='gt', equals=2.5, opacity=0.2)
        event = {k:v for k,v in rule.items() if k!='color'}
        event.update(id=str(uuid4()), on='select', signal='open')
        self.assertEqual(post({**self.doc,'rules':[rule,flow,event]}).status_code,201)
        for extra in ({'equals':'2.5'}, {'token':'no'}, {'script':'no'}, {'values':[]}, {'opacity':1.1},
                      {'signal':'no'}, {'property':['x','y']}):
            self.assertEqual(post({**self.doc,'rules':[{**flow, **extra}]}).status_code,422)
        doc=deepcopy(self.doc)
        doc['instances'][0]['yaw']=float('nan')
        self.assertEqual(post(doc).status_code,400)

    def test_component_pose_scope_and_schema(self):
        objects = json.loads(streamed(self.browser.get(self.parts+'objects.json')))['objects']
        key = next(o['globalId'] for o in objects if o['geometry'])
        self.doc['format'] = 'nbim2.scene/1'
        first = self.doc['instances'][0]
        del first['yaw']
        first.update(rotation=[0,0,0,1], scale=[1,1,1])
        self.doc['instances'].append({**first,'id':str(uuid4())})
        pose = {'position':[0,0.25,0],'rotation':[0,1,0,0],'scale':[1,2,1]}
        first['components'] = {key:pose}
        path = self.root+self.save()
        stored = self.browser.get(path).json()['document']
        self.assertNotIn('components',stored['instances'][1])
        for patch in ({'scale':[1,0,1]}, {'rotation':[1,1,1,1]}, {'yaw':42},
                      {'components':{'not-an-object':pose}},
                      {'components':{key:{**pose,'selected':True}}}):
            doc = {**self.doc,'instances':[{**first,**patch}]}
            self.assertEqual(self.browser.post(self.root+'scenes',doc,content_type='application/json').status_code,422)

    def test_tiles_service_scope_and_relative_paths(self):
        from http.server import BaseHTTPRequestHandler, HTTPServer
        from threading import Thread

        requests = []
        class Origin(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                requests.append(self.path)
                if self.path == "/set/redirect.json":
                    self.send_response(302)
                    self.send_header("Location", "/outside/target.json")
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"asset": {"version": "1.1"},
                    "root": {"boundingVolume": {"region": [0,0,.01,.01,0,2]},
                             "content": {"uri": child}}}).encode())

        origin = self.enterContext(HTTPServer(("127.0.0.1", 0), Origin))
        thread = Thread(target=origin.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(origin.shutdown)
        address = f"http://127.0.0.1:{origin.server_port}/set/site.json"
        project = self.root.split("/")[-2]
        for bad in (address + "?key=secret", address.replace("site.json", "file.bin")):
            with self.assertRaises(CommandError):
                call_command("register_map", project, "3DTILES", bad, "园区", stdout=StringIO())
        call_command("register_map", project, "3DTILES", address, "园区", stdout=StringIO())
        data = self.browser.get(self.root).json()
        self.assertNotIn(address, json.dumps(data))
        key = data["tileServices"][0]["id"]
        foreign, other, _ = seed()
        for source in ({"tilesService": key}, {"tilesUrl": address}):
            self.assertEqual(foreign.post(other+"versions", source).status_code, 404)
            self.assertEqual(foreign.post(self.root+"versions", source).status_code, 404)
        self.assertFalse(requests)
        for child in ("../target.glb", "%2E%2E/target.glb", "%252E%252E/target.glb",
                      "tileset.json", "/outside/target.glb", address):
            requests.clear()
            response = self.browser.post(self.root+"versions", {"tilesService": key})
            self.assertEqual(response.status_code, 422)
            self.assertEqual(requests, ["/set/site.json"])
        child = "redirect.json"
        requests.clear()
        self.assertEqual(self.browser.post(self.root+"versions", {"tilesUrl": address}).status_code, 502)
        self.assertEqual(requests, ["/set/site.json", "/set/redirect.json"])
        self.assertEqual(self.browser.get(self.root).json()["tilesets"], [])

    def test_instanced_content_requires_local_model_and_bounded_positions(self):
        from processor.tileset import check_binary

        with Version.objects.get(pk=self.model["version"]).mesh.open() as mesh:
            glb = mesh.read()

        def packet(fmt=1, count=1, offset=0):
            table = json.dumps({"INSTANCES_LENGTH": count, "POSITION": {"byteOffset": offset}}).encode()
            table += b" " * (-len(table) % 8)
            model = glb if fmt else b"tree.glb"
            header = struct.pack("<4s7I", b"i3dm", 1, 48+len(table)+len(model), len(table), 16, 0, 0, fmt)
            return header + table + bytes(16) + model

        check_binary("models/forest.i3dm", packet())
        for data in (packet(0), packet(2), packet(count=2), packet(count=-1), packet(offset=8), packet()[:-1]):
            with self.assertRaises(ValueError):
                check_binary("models/forest.i3dm", data)

    def test_spatial_version_roundtrip_and_scope(self):
        def package(uri):
            data = BytesIO()
            with ZipFile(data, "w") as archive:
                archive.writestr("tileset.json", json.dumps({
                    "asset":{"version":"1.1"}, "geometricError": 100,
                    "root":{"boundingVolume":{"region":[0,0,0.01,0.01,0,20]}, "geometricError":0,
                            "content":{"uri":uri}}}))
                with Version.objects.get(pk=self.model["version"]).mesh.open() as mesh:
                    archive.writestr("content/site.glb", mesh.read())
                archive.writestr("unrelated.json", "{}")
            return SimpleUploadedFile("building.zip", data.getvalue())

        root = self.root
        foreign, other, _ = seed()
        for ref in ("../content/site.glb", "https://example.invalid/site.glb"):
            self.assertEqual(self.browser.post(root+"versions", {"file":package(ref)}).status_code, 422)
        res = self.browser.post(root+"versions", {"file":package("content/site.glb")})
        self.assertEqual(res.status_code,201,res.content)
        info = res.json()
        self.assertEqual(info["kind"], "tiles")
        self.assertEqual(self.browser.get(root).json()["tilesets"],[info])
        self.assertEqual(foreign.get(other).json()["tilesets"],[])
        path = "tilesets/" + info["version"] + "/"
        self.assertEqual(self.browser.get(root+path+"tileset.json").json()["asset"]["version"],"1.1")
        self.assertEqual(self.browser.get(root+path+"content/site.glb").content[:4],b"glTF")
        self.assertEqual(self.browser.get(root+path+"unrelated.json").status_code,404)
        self.assertEqual(self.browser.get(root+"versions/"+info["version"]+"/asset.glb").status_code,404)
        self.assertEqual(foreign.get(root+path+"tileset.json").status_code,404)
        self.assertEqual(foreign.get(other+path+"tileset.json").status_code,404)
        self.assertEqual(Client().get(root+path+"tileset.json").status_code,401)
        parts = {"part": ["tileset.json", "content/site.glb", "unrelated.json"]}
        bundle = root + path + "bundle"
        self.assertEqual(Client().get(bundle, parts).status_code, 401)
        self.assertEqual(foreign.get(bundle, parts).status_code, 404)
        self.assertEqual(foreign.get(other+path+"bundle", parts).status_code, 404)
        self.assertEqual(self.browser.get(bundle, {"part": ["tileset.json"] * 26}).status_code, 400)
        response = self.browser.get(bundle, parts)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response["Content-Type"].startswith("multipart/form-data; boundary="))
        content = b"".join(response.streaming_content)
        self.assertIn(self.browser.get(root+path+"content/site.glb").content, content)
        self.assertIn(b'name="2"\r\n\r\n404\r\n', content)
        layer = dict(id=str(uuid4()),version=info["version"],visible=True,position=[1,2,3],
                     rotation=[0,0,0,1],scale=[1,1,1])
        spatial = {"origin":{"longitude":0.001,"latitude":0.001,"height":10}, "layers":[layer]}
        self.doc["format"]="nbim2.scene/1"
        self.doc["instances"]=[]
        self.doc["spatial"]=spatial
        saved=self.save()
        delivery = self.browser.post(root+"scenes/delivery", self.doc, content_type="application/json")
        self.assertEqual(delivery.status_code, 200)
        with ZipFile(BytesIO(streamed(delivery))) as site:
            self.assertCountEqual([k for k in site.namelist() if k.startswith("tilesets/")],
                                  [path+"tileset.json", path+"content/site.glb"])
            self.assertEqual(site.read(path+"content/site.glb"), self.browser.get(root+path+"content/site.glb").content)
        self.assertEqual(self.browser.get(root+saved).json()["document"]["spatial"],spatial)
        self.assertEqual(foreign.post(other+"scenes",self.doc,content_type="application/json").status_code,404)
        layer.update(frame="local-z-up", anchor=spatial["origin"])
        self.assertEqual(self.browser.post(root+"scenes",self.doc,content_type="application/json").status_code,422)
        del layer["frame"], layer["anchor"]
        layer["url"]="https://example.invalid"
        self.assertEqual(self.browser.post(root+"scenes",self.doc,content_type="application/json").status_code,422)
        del layer["url"]
        layer["version"]=self.model["version"]
        self.assertEqual(self.browser.post(root+"scenes",self.doc,content_type="application/json").status_code,404)

    def test_multiple_contents_require_every_part_and_local_schema(self):
        def upload(uri, schema="metadata/schema.json"):
            data = BytesIO()
            with ZipFile(data, "w") as archive:
                archive.writestr("tileset.json", json.dumps({
                    "asset": {"version": "1.1"}, "geometricError": 0, "schemaUri": schema,
                    "root": {"boundingVolume": {"sphere": [0, 0, 0, 40]}, "geometricError": 0,
                             "contents": [{"uri": "a.glb"}, {"uri": uri}]}}))
                with Version.objects.get(pk=self.model["version"]).mesh.open() as mesh:
                    geometry = mesh.read()
                archive.writestr("a.glb", geometry)
                archive.writestr("b.glb", geometry)
                archive.writestr("metadata/schema.json", '{"id":"test","classes":{}}')
            return self.browser.post(self.root+"versions", {"file": SimpleUploadedFile("tree.zip", data.getvalue())})

        for part in ("missing.glb", "../b.glb", "https://example.invalid/b.glb", "tileset.json"):
            self.assertEqual(upload(part).status_code, 422)
        self.assertEqual(upload("b.glb", "../schema.json").status_code, 422)
        self.assertEqual(self.browser.get(self.root).json()["tilesets"], [])
        ok = upload("b.glb")
        self.assertEqual(ok.status_code, 201, ok.content)
        model = ok.json()
        self.assertEqual(model["stats"]["glb"], 2)
        root = self.root+"tilesets/"+model["version"]+"/"
        self.assertEqual(self.browser.get(root+"metadata/schema.json").json()["id"], "test")
        self.assertEqual(self.browser.get(root+"tileset.json").json()["root"]["contents"][1]["uri"], "b.glb")

    def test_gltf_package_content_identity_and_project_scope(self):
        geometry = streamed(self.browser.get(self.parts+"geometry.glb"))
        n = struct.unpack_from("<I", geometry, 12)[0]
        doc = json.loads(geometry[20:20+n])
        buf = doc["buffers"][0]
        payload = geometry[28+n:28+n+buf["byteLength"]]
        buf["uri"] = "../数据/site%20mesh.bin"
        doc["extras"] = {"tags":["保留嵌套目录和材质索引"]}
        target = self.root+"versions"

        def package(uri, extra=False):
            data = BytesIO()
            with ZipFile(data, "w") as z:
                entry = {**doc,"buffers":[{**buf,"uri":uri}]}
                z.writestr("目录/模型/main.gltf", json.dumps(entry))
                if extra:
                    z.writestr("目录/模型/other.gltf", json.dumps(entry))
                z.writestr("目录/数据/site mesh.bin", payload)
            return SimpleUploadedFile("建筑.zip", data.getvalue())

        for uri in ("missing.bin", "https://example.invalid/site.bin", "../../../site.bin"):
            self.assertEqual(self.browser.post(target, {"file":package(uri)}).status_code, 422)
        self.assertEqual(self.browser.post(target, {"file":package(buf["uri"], True)}).status_code, 422)
        self.assertEqual(self.browser.get(self.root).json()["graphics"], [])
        source = package(buf["uri"])
        digest = sha256(source.read()).hexdigest()
        source.seek(0)
        res = self.browser.post(target, {"file":source})
        self.assertEqual(res.status_code, 201, res.content)
        info = res.json()
        self.assertEqual(info["kind"], "gltf")
        url = target+"/"+info["version"]+"/"
        data = json.loads(streamed(self.browser.get(url+"structure.json")))
        packed = streamed(self.browser.get(url+"asset.glb"))
        self.assertEqual(data["sourceSHA256"], digest)
        self.assertEqual(data["geometrySHA256"], sha256(packed).hexdigest())
        self.assertEqual(data["format"], "nbim2.gltf/2")
        self.assertEqual(info["stats"]["geometryBytes"], len(packed))
        n = struct.unpack_from("<I", packed, 12)[0]
        del buf["uri"]
        self.assertEqual(doc, json.loads(packed[20:20+n]))
        self.assertEqual(payload, packed[28+n:28+n+len(payload)])
        self.assertEqual(self.browser.get(url+"source.glb").status_code,404)
        self.assertEqual(Client().get(url+"asset.glb").status_code,401)
        foreign, _, _ = seed()
        self.assertEqual(foreign.get(url+"asset.glb").status_code,404)
        newer = self.browser.post(target, {"asset":info["asset"],"file":SimpleUploadedFile("新.glb", packed)})
        self.assertEqual(newer.status_code, 201, newer.content)
        self.assertEqual(info["asset"], newer.json()["asset"])
        self.assertNotEqual(info["version"], newer.json()["version"])
        self.assertEqual(streamed(self.browser.get(url+"asset.glb")), packed)

    def test_fbx_converter_not_configured_does_not_publish(self):
        from unittest.mock import patch
        # The worker must not search the job directory for an executable.
        with patch.dict("os.environ", {"NBIM2_BLENDER":""}):
            r = self.browser.post(self.root+"versions", {"file":SimpleUploadedFile("test.fbx", b"FBX")})
        self.assertEqual(r.status_code, 503, r.content)
        self.assertIn("Blender", r.content.decode())
        self.assertEqual(self.browser.get(self.root).json()["graphics"], [])

    def test_fbx_embedded_output_is_an_authorized_graphic_only(self):
        import os
        from zipfile import ZipFile
        path = settings.LAB / "samples" / "Robot-set.zip"
        if not os.getenv("NBIM2_BLENDER") or not path.exists():
            self.skipTest("Set NBIM2_BLENDER and run python -m checks.fbx_assets")
        with path.open("rb") as src:
            r = self.browser.post(self.root+"versions", {"file":src})
        self.assertEqual(r.status_code,201,r.content)
        model = r.json()
        self.assertEqual(model["kind"],"gltf")
        self.assertEqual(model["stats"]["sourceFormat"],"FBX 7400")
        self.assertEqual(model["stats"]["animations"],10)
        url = self.root+"versions/"+model["version"]+"/"
        foreign, _, _ = seed()
        self.assertEqual(foreign.get(url+"asset.glb").status_code, 404)
        self.assertEqual(self.browser.get(url+"source.glb").status_code, 404)
        self.assertEqual(self.browser.get(url+"source.fbx").status_code, 404)
        self.assertEqual(self.browser.get(url+"objects.json").status_code, 404)
        data = streamed(self.browser.get(url+"asset.glb"))
        n = struct.unpack_from("<I", data, 12)[0]
        doc = json.loads(data[20:20+n])
        self.assertEqual(len(doc["skins"][0]["joints"]), 22)
        nodes = json.loads(streamed(self.browser.get(url+"structure.json")))["nodes"]
        jointed = next(nodes[i]["id"] for i, node in enumerate(doc["nodes"]) if "skin" in node)
        item = dict(id=str(uuid4()), version=model["version"], kind="gltf", position=[0,0,0],
                    rotation=[0,0,0,1], scale=[1,1,1], nodeGeometry={jointed:{"center":True}})
        invalid = dict(name="蒙皮", format="nbim2.scene/1", instances=[item], rules=[])
        response = self.browser.post(self.root+"scenes", invalid, content_type="application/json")
        self.assertEqual(response.status_code, 422)
        self.assertIn("普通三角网格", response.json()["error"])
        self.assertEqual(len(doc["images"]),2)
        extracted = set()
        for image in doc["images"]:
            self.assertNotIn("uri", image)
            view = doc["bufferViews"][image["bufferView"]]
            start = n+28+view.get("byteOffset",0)
            extracted.add(data[start:start+view["byteLength"]])
        with ZipFile(path) as archive:
            self.assertEqual(extracted,{archive.read(name) for name in archive.namelist() if name.endswith(".png")})
        self.assertNotIn(str(settings.LAB),json.dumps(doc))

    def test_light_edits_belong_to_active_nodes_and_their_light_kind(self):
        original = streamed(self.browser.get(self.parts+"geometry.glb"))
        n = struct.unpack_from("<I", original, 12)[0]
        model = json.loads(original[20:20+n])
        extension = "KHR_lights_punctual"
        model.setdefault("extensionsUsed", []).append(extension)
        model.setdefault("extensions", {})[extension] = {"lights": [{"type":"directional"}, {"type":"spot","spot":{}}]}
        for light in (0, 1, 0):
            model["nodes"].append({"extensions": {extension: {"light": light}}})
        model["scenes"][model.get("scene", 0)]["nodes"].extend([len(model["nodes"])-3, len(model["nodes"])-2])
        chunk = json.dumps(model).encode()
        chunk += b" " * (-len(chunk) % 4)
        header = struct.pack("<4sIII4s", b"glTF", 2, len(original)-n+len(chunk), len(chunk), b"JSON")
        raw = header + chunk + original[20+n:]
        res = self.browser.post(self.root+"versions", {"file": SimpleUploadedFile("lit.glb", raw)})
        self.assertEqual(res.status_code, 201, res.content)
        version = res.json()["version"]
        nodes = json.loads(streamed(self.browser.get(self.root+"versions/"+version+"/structure.json")))["nodes"]
        sun, spot, inactive = [node["id"] for node in nodes[-3:]]
        item = dict(id=str(uuid4()), version=version, kind="gltf", position=[0,0,0],
                    rotation=[0,0,0,1], scale=[1,1,1], nodeLights={sun:{"intensity":0}, spot:{"cone":20}})
        self.doc = dict(name="灯具", format="nbim2.scene/1", instances=[item], rules=[])
        self.save()
        for edit in ({sun:{"cone":30}}, {sun:{"distance":10}}, {inactive:{"intensity":0}},
                     {spot:{"penumbra":2}}, {nodes[0]["id"]:{"intensity":1}}, {spot:{"kind":"point"}}):
            item["nodeLights"] = edit
            self.assertEqual(self.browser.post(self.root+"scenes", self.doc, content_type="application/json").status_code,422)

    def test_glb_version_node_scope_and_raw_roundtrip(self):
        # Use the same real geometry as the IFC test, but upload only its
        # standalone GLB. No business identity is inferred from mesh names.
        original = streamed(self.browser.get(self.root+"versions/"+self.model["version"]+"/geometry.glb"))
        def submit(raw):
            return self.browser.post(self.root+"versions", {"file":SimpleUploadedFile("site.glb", raw)})

        self.assertEqual(submit(original[:24]).status_code,422)
        response = submit(original)
        self.assertEqual(response.status_code,201,response.content)
        info = response.json()
        self.assertEqual(self.browser.get(self.root).json()["graphics"],[info])
        key = info["version"]
        url = self.root + "versions/"+key+"/"
        data = json.loads(streamed(self.browser.get(url+"structure.json")))
        self.assertEqual(data["sourceSHA256"], sha256(original).hexdigest())
        self.assertEqual(streamed(self.browser.get(url+"source.glb")), original)
        self.assertEqual(self.browser.get(url+"objects.json").status_code,404)
        self.assertEqual(Client().get(url+"source.glb").status_code,401)
        foreign, other, _ = seed()
        self.assertEqual(foreign.get(url+"structure.json").status_code,404)
        pose = dict(position=[0,0,0],rotation=[0,0,0,1],scale=[1,1,1])
        item = dict(id=str(uuid4()),version=key,kind="gltf",nodes={data["nodes"][0]["id"]:pose},**pose)
        self.doc = dict(name="GLB", format="nbim2.scene/1",instances=[item],rules=[])
        target = dict(instance=item['id'], version=key, node=data["nodes"][0]["id"])
        item["hiddenNodes"] = [target["node"]]
        self.doc["motions"] = [dict(kind="object", id=str(uuid4()), name="节点", loop="once",
                                    target=target, keys=[dict(at=0, pose=pose, visible=True)])]
        saved = self.save()
        self.assertEqual(self.browser.get(self.root+saved).json()["document"],self.doc)
        for ids in ([str(uuid4())], item["hiddenNodes"] * 2):
            doc = dict(self.doc, instances=[dict(item, hiddenNodes=ids)])
            self.assertEqual(self.browser.post(self.root+"scenes", doc, content_type="application/json").status_code,422)
        item.pop("hiddenNodes")
        mesh = next(n["id"] for n in data["nodes"] if n["geometry"])
        item["nodeGeometry"] = {mesh: {"center": True, "vertexNormals": True}}
        self.save()
        for bad in ({str(uuid4()): {"center": True}}, {mesh: {"vertexNormals": "true"}}, {mesh: {"positions": []}}):
            doc = dict(self.doc, instances=[dict(item, nodeGeometry=bad)])
            self.assertEqual(self.browser.post(self.root+"scenes", doc, content_type="application/json").status_code,422)
        item.pop("nodeGeometry")
        self.assertEqual(foreign.post(other+"scenes",self.doc,content_type="application/json").status_code,404)
        target["node"] = str(uuid4())
        self.assertEqual(self.browser.post(self.root+"scenes",self.doc,content_type="application/json").status_code,422)
        self.doc.pop("motions")
        model = dict(version=key, scale=0.5, yaw=90)
        route = dict(id=str(uuid4()), kind="path", name="巡查", loop="once", points=[[0,0,0],[1,0,0]],
                     speed=1, height=1.4, pitch=5, distance=4, showLine=False,
                     actor=dict(step=0.7, offset=0, model=model))
        # No placement references the model: the path alone must enforce its project.
        tour = dict(self.doc, instances=[], motions=[route])
        self.assertEqual(self.browser.post(self.root+"scenes",tour,content_type="application/json").status_code,201)
        self.assertEqual(foreign.post(other+"scenes",tour,content_type="application/json").status_code,404)
        model["animation"] = str(uuid4())
        self.assertEqual(self.browser.post(self.root+"scenes",tour,content_type="application/json").status_code,422)
        item["nodes"][str(uuid4())]=pose
        self.assertEqual(self.browser.post(self.root+"scenes",self.doc,content_type="application/json").status_code,422)
        item.pop("nodes")
        node, material = data["nodes"][0]["id"], data["materials"][0]["id"]
        hdr = b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 4 +X 8\n" + (b"\x02\x02\x00\x08"+b"\x88\x80"*4)*4
        def picture(client, root):
            return client.post(root+"versions", {"file":SimpleUploadedFile("map.hdr",hdr)}).json()["version"]
        version = picture(self.browser, self.root)
        item["materials"] = {material:dict(textures={"baseColor":version})}
        textures = {"baseColor":None, "normal":version}
        group = {material:dict(textures=textures)}
        item["nodeMaterials"] = {node:group}
        saved = self.save()
        self.assertEqual(self.browser.get(self.root+saved).json()["document"],self.doc)
        for v, code in [(key,404), (picture(foreign, other),404), ("http://example.invalid/a",422)]:
            textures["normal"] = v
            self.assertEqual(self.browser.post(self.root+"scenes",self.doc,content_type="application/json").status_code,code)
        textures.pop("normal")
        for bad in [{material:group}, {node:{node:dict(color="#00bb00")}}]:
            item["nodeMaterials"] = bad
            self.assertEqual(self.browser.post(self.root+"scenes",self.doc,content_type="application/json").status_code,422)
        item.pop("nodeMaterials")
        item["materials"]={data["nodes"][0]["id"]:{"roughness":0.5}}
        self.assertEqual(self.browser.post(self.root+"scenes",self.doc,content_type="application/json").status_code,422)
        item.pop("materials")
        item.pop("kind")
        self.assertEqual(self.browser.post(self.root+"scenes",self.doc,content_type="application/json").status_code,404)

    def test_registered_tile_directory(self):
        other, _, _ = seed()
        with TemporaryDirectory(dir=settings.LAB) as tmp, self.settings(LAB=Path(tmp)):
            tiles = settings.LAB / 'tiles'
            tiles.mkdir()
            private = settings.LAB / 'outside.json'
            private.write_text('{}')
            authorized=settings.LAB/'allowed'
            authorized.mkdir()
            (authorized/'root.json').write_text('{}')
            (authorized/'other.txt').write_text('not served')
            base=self.root+'tiles/'
            self.assertEqual(self.browser.get(base+'root.json').status_code,404)
            grant=tiles/(self.root.split('/')[-2]+'.json')
            grant.write_text(json.dumps({'root':str(authorized),'entry':'root.json'}))
            with closing(self.browser.get(base+'root.json')) as response:
                self.assertEqual(response.status_code,200)
                self.assertEqual(b''.join(response.streaming_content),b'{}')
            self.assertEqual(other.get(base+'root.json').status_code,404)
            for file in ('../outside.json','%2e%2e/outside.json','..%5coutside.json','other.txt','C:/outside.json'):
                self.assertEqual(self.browser.get(base+file).status_code,404)
